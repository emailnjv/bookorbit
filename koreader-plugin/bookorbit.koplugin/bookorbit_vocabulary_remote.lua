local Capabilities = require("bookorbit_capabilities")
local Delivery = require("bookorbit_delivery")
local Local = require("bookorbit_vocabulary_local")
local _ = require("bookorbit_gettext")
local Remote = {}

local function key(q) return table.concat({ q.kind, q.order or "", q.notes and "1" or "0", q.value or "" }, "|") end

function Remote.account(menu) return menu.client and Delivery.key(menu.client) end

function Remote.source(kind, p)
    if kind == "vocab_inbox" then
        if p.mode == "any" or p.layout ~= "list" then return "inbox" end
        return "list", { kind = p.mode }
    end
    if kind == "vocab_languages" and p.mode ~= "language" then return "languages" end
    if kind == "vocab_languages" or (kind == "vocab_milestones" and (p.mode == "defined" or p.mode == "language")) then
        return "list", { kind = p.mode, value = p.value }
    end
    if kind == "vocab_favorites" then
        return "list", { kind = p.mode, value = p.value, order = p.order, notes = p.layout == "notes" }
    end
    if kind == "vocab_context" and p.mode == "account" then return "list", { kind = "context", order = p.order } end
end

function Remote.collect(menu, request, item)
    local p = item.props or {}
    local source, q = Remote.source(item.type, p)
    if not source or (p.owner and p.owner ~= Remote.account(menu)) then return end
    if item.type == "vocab_inbox" then request.inbox = true end
    if q then
        request.lists = request.lists or {}
        request.lists[key(q)] = q
    else
        request[source] = true
    end
end

function Remote.usable(menu, cache) return cache and not menu.vocabulary_denied and cache.account == Remote.account(menu) end

function Remote.missing(menu, request, cache)
    if not request or not next(request) then return false end
    if not Remote.usable(menu, cache) then return true end
    if request.inbox and not cache.inbox or request.languages and not cache.languages then return true end
    for id in pairs(request.lists or {}) do
        if not (cache.lists and cache.lists[id]) then return true end
    end
    return false
end

local function wire(q, now, rotation, page)
    local seed
    if q.order == "daily" then
        seed = os.date("%Y-%m-%d", now)
    elseif q.order == "open" then
        seed = tostring(rotation)
    end
    return { kind = q.kind, value = q.value, notes = q.notes, seed = seed, page = page }
end

local function fetch(menu, body, opts)
    body.schemaVersion = 1
    body.monthStart = Local.period(os.time(), "month")
    return menu:fetch(
        _("Updating Home…"),
        function() return menu.client:request("POST", "/koreader/plugin/vocabulary/widgets", menu.client:withDevice(body)) end,
        opts
    )
end

function Remote.forget(menu)
    menu.vocabulary_denied = true
    local old = menu:dashboardCache()
    if old and old.boardVocabulary then
        old.boardVocabulary = nil
        menu:cacheDashboard(old)
    end
    local dashboard = menu.current_context and menu.current_context.dashboard
    if dashboard then dashboard.boardVocabulary = nil end
end

function Remote.refresh(menu, request, old, opts)
    local client = menu.client
    local account = Remote.account(menu)
    local function current()
        return menu.client == client
            and Remote.account(menu) == account
            and (not opts or not opts.is_current or opts.is_current())
    end
    if not current() then return nil, "cancelled" end
    menu:listEnsureCapabilities()
    if not current() then return nil, "cancelled" end
    local caps = Capabilities.cached(client)
    local previous = Remote.usable(menu, old) and old or nil
    if not caps then
        if previous then previous.stale = true end
        return previous
    end
    if not caps.vocabularyWidgetsV1 then return nil end
    local cache = { account = account, lists = {}, at = os.time(), rotation = menu.vocabulary_rotation or os.time() }
    local keys = {}
    for id in pairs(request.lists or {}) do
        keys[#keys + 1] = id
    end
    table.sort(keys)
    for first = 1, math.max(1, #keys), 8 do
        local body = {}
        if first == 1 then
            body.inbox, body.languages = request.inbox, request.languages
        end
        for i = first, math.min(first + 7, #keys) do
            body.lists = body.lists or {}
            table.insert(body.lists, wire(request.lists[keys[i]], cache.at, cache.rotation))
        end
        local response, err = fetch(menu, body, opts)
        if not current() or err == "cancelled" then return nil, "cancelled" end
        if err == 401 or err == 403 then
            Remote.forget(menu)
            return nil
        end
        if not response or response.schemaVersion ~= 1 then
            if previous and (type(err) ~= "number" or err == 429 or err >= 500) then
                cache.stale = true
                if first == 1 then
                    cache.inbox = request.inbox and previous.inbox
                    cache.languages = request.languages and previous.languages
                end
                for i = first, math.min(first + 7, #keys) do
                    cache.lists[keys[i]] = previous.lists and previous.lists[keys[i]]
                end
            end
        else
            menu.vocabulary_denied = false
            if first == 1 then
                cache.inbox, cache.languages = response.inbox, response.languages
            end
            for i, list in ipairs(response.lists or {}) do
                local id = keys[first + i - 1]
                if id then
                    list.at, list.rotation = cache.at, cache.rotation
                    cache.lists[id] = list
                end
            end
        end
    end
    return cache
end

function Remote.get(menu, item, d)
    local p = item.props
    local source, q = Remote.source(item.type, p)
    if p.owner and p.owner ~= Remote.account(menu) then return nil, "account" end
    local cache = d.vocabulary_cache
    if menu.vocabulary_denied then return nil, "denied" end
    local caps = menu.client and Capabilities.cached(menu.client)
    if caps and not caps.vocabularyWidgetsV1 then return nil, "server" end
    if not Remote.usable(menu, cache) then return nil, "refresh" end
    local data = q and cache.lists and cache.lists[key(q)] or cache[source]
    if not data then return nil, "refresh" end
    local result = {
        remote = true,
        account = cache.account,
        stale = cache.stale or d.stale or not d.online,
        rotation = cache.rotation,
        at = cache.at,
    }
    if item.type == "vocab_inbox" then
        result.inbox = cache.inbox
        result.total = cache.inbox and cache.inbox[p.mode] or 0
        if p.mode ~= "any" then result.query = { kind = p.mode } end
    end
    if q then
        result.query = q
        result.at, result.rotation = data.at or cache.at, data.rotation or cache.rotation
        result.rows, result.total, result.defined, result.added = data.rows, data.total, data.defined, data.added
    elseif source == "languages" then
        result.groups = {}
        for _, r in ipairs(data) do
            local label = r.language ~= "" and r.language or _("Unknown")
            local count = p.mode == "coverage" and math.floor(100 * r.defined / r.count + 0.5)
                or p.mode == "added" and r.added
                or r.count
            table.insert(
                result.groups,
                {
                    label = label,
                    count = count,
                    query = r.language == "" and { kind = "unknown" } or { kind = "language", value = r.language },
                }
            )
        end
    end
    return result
end

function Remote.page(menu, q, page, result, onPage)
    if result.account ~= Remote.account(menu) or menu.vocabulary_denied then return end
    if not require("ui/network/manager"):isConnected() then
        return require("bookorbit_toast").error(_("Connect to load more words."))
    end
    local account = Remote.account(menu)
    menu:runConnected(function()
        if Remote.account(menu) ~= account or menu.vocabulary_denied then return end
        local response, err =
            fetch(menu, { lists = { wire(q, result.at or os.time(), result.rotation or os.time(), page) } })
        if Remote.account(menu) ~= account or err == "cancelled" then return end
        if err == 401 or err == 403 then
            Remote.forget(menu)
            menu:updateItems(nil, true)
        end
        if not response or not response.lists or not response.lists[1] then return menu:showServerError(err) end
        onPage(response.lists[1])
    end)
end
return Remote
