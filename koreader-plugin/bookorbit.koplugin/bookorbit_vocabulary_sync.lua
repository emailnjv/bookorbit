local Index = require("bookorbit_vocabulary_index")
local Reader = require("bookorbit_vocabulary_reader")
local Network = require("ui/network/manager")
local UI = require("ui/uimanager")
local Toast = require("bookorbit_toast")
local WifiSession = require("bookorbit_wifi_session")
local _ = require("bookorbit_gettext")
local Sync = {}
local path = "/koreader/plugin/vocabulary/runs"
local active = {}

local function message(reason)
    if reason == "unsupported_server" then return _("Update the BookOrbit server to sync vocabulary.") end
    if reason == "confirm_sharing" then return _("Sharing limits changed. Confirm vocabulary sync again on this reader.") end
    if reason == "denied" then return _("Check your login and Vocabulary permission.") end
    if reason == "drop" then return _("Confirm the smaller vocabulary list first.") end
    if reason == "invalid" then return _("Some words could not sync. Check the list and retry.") end
    if reason == "paused" then return _("Vocabulary paused. Retry to resume.") end
    if reason == "changed" then return _("Vocabulary changed during sync. Retry to compare again.") end
    return Reader.message(reason)
end

local function newScan(rebuild, consent)
    local now = os.time()
    return { started = now, id = tostring(now) .. "-" .. math.random(100000,999999),
        signature = Reader.signature(), cursor = "", limit = 100, bytes = 262144, sequence = 0,
        scanned = 0, failed = 0, consent = consent == true, rebuild = rebuild == true }
end

-- Each job does at most one request. The coordinator can run a higher priority
-- progress or annotation job between any two pages.
local function step(client, state, current, policy)
    local scan = state.scan
    local function save(fn)
        if not current() then return end
        Index.transaction(client, function(s, db)
            if s.scan and s.scan.id == scan.id then fn(s, db) end
        end)
    end
    local function send(suffix, body)
        local result, err, details = client:request("POST", path .. suffix, client:withDevice(body))
        if result and type(result.generation) == "number" then return result end
        if err == 401 or err == 403 then return nil, "denied" end
        if err == 409 then
            if suffix:match("/complete$") and type(details) == "table" and details.message == "Confirm missing vocabulary words" then
                return nil, "drop"
            end
            return nil, "changed"
        end
        if err == 429 then return nil, "paused", type(details) == "table" and tonumber(details.retryAfter) or 60 end
        if err == 413 or err == 400 then return nil, "invalid" end
        return nil, "paused", type(details) == "table" and tonumber(details.retryAfter) or nil
    end
    if not scan.generation then
        local supported = require("bookorbit_capabilities").supports(client, "vocabularySyncV1")
        if supported == false then return "unsupported_server" end
        if not supported then return "paused" end
        if not current() then return end
        local result, reason, delay = send("", { schemaVersion = 1, runId = scan.id, consent = scan.consent,
            context = policy.context, counters = policy.counters, policyVersion = policy.policyVersion,
            titles = policy.policyVersion and policy.titles, dates = policy.policyVersion and policy.dates })
        if not result then return reason, delay end
        save(function(s)
            s.scan.generation = result.generation
            s.scan.consent = false
            s.scan.limit = math.min(100, result.maxRows)
            s.scan.bytes = math.min(262144, result.maxBytes)
        end)
        return "next"
    end
    local prefix = "/" .. scan.generation
    if scan.pending then
        local p = scan.pending
        local result, reason, delay = send(prefix .. "/batches",
            { sequence = scan.sequence + 1, rows = p.rows, missing = p.missing })
        if reason == "invalid" then
            save(function(s)
                local n = #(p.stamps or p.missing)
                if n == 1 then
                    if p.missing then s.scan.missingCursor = p.missing[1] else s.scan.cursor = p.stamps[1][1] end
                    s.scan.failed = s.scan.failed + 1
                    s.scan.limit = 100
                else
                    s.scan.limit = math.floor(n / 2)
                end
                s.scan.pending = nil
            end)
            return "next"
        end
        if not result then return reason, delay end
        if result.sequence ~= scan.sequence + 1 or result.generation ~= scan.generation then return "changed" end
        save(function(s, db) Index.ack(db, s.scan, result) end)
        return "next"
    end
    if not scan.signature or Reader.signature() ~= scan.signature then return "changed" end
    if scan.missingCursor == nil then
        local page, reason = Reader.page(scan.cursor, scan.limit, policy)
        if not page then return reason end
        if #page.rows > 0 then
            save(function(s, db)
                Index.prepare(db, s.scan, page.rows)
                if not s.scan.pending.rows then Index.ack(db, s.scan) end
            end)
            return "next"
        end
        if scan.failed > 0 then return "invalid" end
        local total, err = Reader.count()
        if not total then return err end
        if total ~= scan.scanned then return "changed" end
        if not scan.confirmDrop and (scan.scanned == 0 or scan.scanned * 4 <= (state.total or 0) * 3) then return "drop" end
        save(function(s) s.scan.missingCursor = "" end)
        return "next"
    end
    local more
    save(function(s, db)
        Index.missing(db, s.scan)
        more = s.scan.pending ~= nil
    end)
    if more then return "next" end
    local result, reason, delay = send(prefix .. "/complete", {
        sequence = scan.sequence, clean = true, confirmDrop = scan.confirmDrop == true })
    if not result then return reason, delay end
    if not result.complete or result.generation ~= scan.generation then return "changed" end
    save(function(s, db) Index.finish(db, s, result) end)
    return "done"
end

local function run(plugin, client, manual)
    local key = Index.key(client)
    if active[key] then return end
    local function current()
        return active[key] == plugin and plugin:isLoggedIn() and Index.key(plugin:newClient()) == key
    end
    local submit, policy
    local function work()
        if not current() or plugin.vocabulary_suspended then return end
        local state = Index.load(client)
        if not state.scan then return end
        if not manual and (not state.auto or not plugin.settings.auto_sync) then return end
        if not Network:isConnected() then return "paused" end
        if not policy then
            local supported = require("bookorbit_capabilities").supports(client, "vocabularyPolicyV1")
            if supported == nil then return "paused" end
            local limits = { context = true, counters = true, titles = true, dates = true }
            if supported then
                local err
                limits, err = client:request("POST", "/koreader/plugin/vocabulary/policy", client:withDevice({}))
                if err == 401 or err == 403 then return "denied" end
                if type(limits) ~= "table" or type(limits.policyVersion) ~= "number" then return "paused" end
            end
            policy = { policyVersion = limits.policyVersion, context = limits.context == true and state.context == true,
                counters = limits.counters == true and state.counters == true, titles = limits.titles == true and state.titles ~= false,
                dates = limits.dates == true and state.dates ~= false }
            if not current() then return end
            local previous = state.lastPolicy
            if previous and not state.scan.consent then
                for _, field in ipairs({ "context", "counters", "titles", "dates" }) do
                    if policy[field] and not previous[field] then
                        Index.transaction(client, function(s)
                            s.scan, s.allowed, s.auto, s.withLibrary = nil, false, false, false
                        end)
                        return "confirm_sharing"
                    end
                end
            end
            if state.scan.policyVersion ~= limits.policyVersion or not previous then
                Index.transaction(client, function(s)
                    if not s.scan or s.scan.id ~= state.scan.id then return end
                    if s.scan.pending or s.scan.generation then s.scan = newScan(true, s.scan.consent) end
                    s.scan.policyVersion = limits.policyVersion
                    s.lastPolicy = policy
                end)
            end
            if supported or previous or state.scan.policyVersion then return "next" end
        end
        return step(client, state, current, policy)
    end
    local function page()
        local ok, reason, delay = pcall(work)
        if not current() then
            if active[key] == plugin then active[key] = nil end
            return
        end
        if ok and reason == "next" then UI:scheduleIn(0.05, submit); return end
        active[key] = nil
        if not ok then reason = "unavailable" end
        if not reason then return end
        if reason == "done" then
            if manual then Toast.show(_("Vocabulary synced")) end
            return
        end
        pcall(Index.transaction, client, function(s)
            s.reason = reason
            if reason == "denied" then s.auto, s.withLibrary, s.allowed, s.scan = false, false, false, nil end
            if reason == "changed" or reason == "invalid" then
                s.failed = s.scan and s.scan.failed
                s.scan = nil
            end
            if reason == "paused" or reason == "busy" then
                s.rateLimited = delay ~= nil
                s.failures = math.min(7, (s.failures or 0) + 1)
                delay = math.max(30 * 2 ^ s.failures, delay or 0)
                s.retry = os.time() + delay
                if s.auto then UI:scheduleIn(delay, function() Sync.auto(plugin) end) end
            end
        end)
        if manual then Toast.error(message(reason)) end
    end
    submit = function()
        if active[key] ~= plugin then return end
        plugin:submitSyncJob{ family = "vocabulary", label = _("Vocabulary"), interactive = false,
            source = manual and "manual" or "auto", priority = 90, run = page }
    end
    active[key] = plugin
    if manual and not Network:isConnected() then
        active[key] = nil
        WifiSession.runWhenConnected(function()
            if plugin:isLoggedIn() and Index.key(plugin:newClient()) == key then run(plugin, client, true) end
        end, { manual = true })
    else submit() end
end

function Sync.auto(plugin)
    if not plugin.settings.auto_sync or not plugin:isLoggedIn() or plugin.vocabulary_suspended or not Network:isConnected() then return end
    local client = plugin:newClient()
    local state = Index.load(client)
    if not state.auto or not state.allowed or not state.last or active[Index.key(client)] then return end
    if (state.retry or 0) > os.time() or os.time() - state.last < 1800 then return end
    if state.reason == "drop" or state.reason == "invalid" or not Reader.signature() then return end
    if not state.scan then Index.transaction(client, function(s) s.scan = newScan() end) end
    run(plugin, client, false)
end

local function saveChoice(client, action)
    local ok, value = pcall(Index.transaction, client, action)
    if not ok then
        Toast.error(message("unavailable"))
        return false
    end
    return value ~= false
end

local function request(plugin, client, state, total, mode)
    local key = Index.key(client)
    local rebuild = mode == "rebuild"
    local include = mode == "library" and not state.withLibrary
    local drop = state.reason == "drop"
    if (state.retry or 0) > os.time() and state.rateLimited then return Toast.error(_("Please wait before retrying.")) end
    local function current()
        return plugin:isLoggedIn() and Index.key(plugin:newClient()) == key and not active[key]
    end
    local function begin()
        if not current() then return end
        local started = saveChoice(client, function(s)
            if s.titles ~= state.titles or s.dates ~= state.dates or s.context ~= state.context or s.counters ~= state.counters or s.allowed ~= state.allowed or s.withLibrary ~= state.withLibrary then
                return false
            end
            if include then s.withLibrary = true end
            if not s.scan or rebuild or not s.allowed then s.scan = newScan(rebuild or not s.allowed, not s.allowed) end
            if drop and s.reason == "drop" and s.scan.signature == Reader.signature() then s.scan.confirmDrop = true end
            s.allowed, s.reason, s.failed = true, nil, nil
        end)
        if started then run(plugin, client, true) end
    end
    if state.allowed and not drop and not rebuild and not include then return begin() end
    local prompt = require("bookorbit_dialog_ui").confirm{
        title = drop and _("Confirm missing words?") or include and _("Include vocabulary every time you use Sync now?") or _("Import vocabulary?"),
        text = client.username .. " · " .. client.server_url .. "\n" .. _("On this reader") .. " · " .. total .. "\n"
            .. _("This includes words from every book and anyone sharing this reader.")
            .. (state.titles ~= false and "\n" .. _("Include book titles") or "")
            .. (state.dates ~= false and "\n" .. _("Include lookup dates") or "")
            .. (state.context and "\n" .. _("Include selected text and passages") or "")
            .. (state.counters and "\n" .. _("Include device counters") or "")
            .. (drop and "\n" .. _("Missing words stay in BookOrbit.") or ""),
        max_lines = 11,
        ok_label = include and _("Include words") or _("Continue"), on_ok = begin,
        on_cancel = include and function()
            if current() then saveChoice(client, function(s) if s.withLibrary == nil then s.withLibrary = false end end) end
        end or nil,
    }
    WifiSession.holdForAnswer(prompt)
end

function Sync.afterSweep(plugin, client)
    local key = Index.key(client)
    if not plugin:isLoggedIn() or plugin.vocabulary_suspended or active[key] or Index.key(plugin:newClient()) ~= key then return end
    local state = Index.load(client)
    if state.withLibrary == false then return end
    if state.reason == "drop" then return Toast.error(message("drop")) end
    local total, reason = Reader.count()
    if not total then
        if state.withLibrary then Toast.error(message(reason)) end
        return
    end
    if total == 0 and not state.withLibrary then return end
    request(plugin, client, state, total, "library")
end

function Sync.menu(plugin)
    if not plugin:isLoggedIn() then return plugin:openSignIn() end
    local client, dialog = plugin:newClient(), require("bookorbit_dialog_ui")
    local key = Index.key(client)
    local state = Index.load(client)
    local total, reason = Reader.count()
    local function modify(action)
        if not plugin:isLoggedIn() or Index.key(plugin:newClient()) ~= key then return end
        if saveChoice(client, action) then Sync.menu(plugin) end
    end
    local function start(mode)
        if reason then return Toast.error(message(reason)) end
        request(plugin, client, state, total, mode)
    end
    local function toggle(field)
        return function()
            modify(function(s)
                if (field == "titles" or field == "dates") and s[field] == nil then s[field] = true end
                s[field] = not s[field]
                if field ~= "auto" then s.allowed, s.scan, s.auto, s.withLibrary = false, nil, false, false end
            end)
        end
    end
    local function flag(value) return value and _("On") or _("Off") end
    local progress = state.scan and state.scan.scanned or 0
    local rows = {}
    if active[key] then
        rows[1] = { label = _("Stop syncing"), sub = tostring(progress), run = function()
            active[key] = nil
            modify(function(s) s.auto, s.withLibrary = false, false end)
        end }
    else
        local problem = reason or state.reason
        local summary = problem and message(problem) or _("On this reader") .. " · " .. tostring(total)
        rows = {
            { label = state.scan and _("Retry") or _("Sync vocabulary"), sub = summary, run = function() start() end },
            { label = _("Include selected text and passages"), sub = flag(state.context), run = toggle("context") },
            { label = _("Include device counters"), sub = flag(state.counters), run = toggle("counters") },
            { label = _("Include book titles"), sub = flag(state.titles ~= false), run = toggle("titles") },
            { label = _("Include lookup dates"), sub = flag(state.dates ~= false), run = toggle("dates") },
            { label = _("Include in Sync now"), sub = flag(state.withLibrary), disabled = not state.withLibrary and state.reason == "drop", run = function()
                if state.withLibrary then modify(function(s) s.withLibrary = false end) else start("library") end
            end },
            { label = _("Auto-sync"), sub = flag(state.auto), disabled = not state.last or not state.allowed or not plugin.settings.auto_sync, run = toggle("auto") },
            { label = _("Resend all words"), run = function() start("rebuild") end },
        }
    end
    local last = state.last and os.date("%x %H:%M", state.last) or _("Never")
    dialog.actions{ title = _("Vocabulary"), sublines = 3, sub = last .. "\n" .. _("Imported / updated / skipped / failed") .. "\n"
        .. table.concat({state.inserted or 0, state.updated or 0, state.skipped or 0, state.failed or 0}, " / "), rows = rows }
end

return Sync
