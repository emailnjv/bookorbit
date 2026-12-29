local Index = require("bookorbit_vocabulary_index")
local Reader = require("bookorbit_vocabulary_reader")
local Network = require("ui/network/manager")
local UI = require("ui/uimanager")
local Toast = require("bookorbit_toast")
local _ = require("bookorbit_gettext")
local Sync = {}
local path = "/koreader/plugin/vocabulary/runs"
local active = {}

local function message(reason)
    if reason == "unsupported_server" then return _("Update the BookOrbit server to sync vocabulary.") end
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
local function step(client, state, current)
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
            context = state.context == true, counters = state.counters == true })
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
        local page, reason = Reader.page(scan.cursor, scan.limit, state)
        if not page then return reason end
        if #page.rows > 0 then
            save(function(s, db)
                Index.prepare(db, s.scan, page.rows)
                if not s.scan.pending.rows then Index.ack(db, s.scan) end
            end)
            return "next"
        end
        if scan.failed > 0 then return "invalid" end
        local check = Reader.recent()
        if check.reason then return check.reason end
        if check.total ~= scan.scanned then return "changed" end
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
    local submit
    local function work()
        if not current() or plugin.vocabulary_suspended then return end
        local state = Index.load(client)
        if not state.scan then return end
        if not manual and (not state.auto or not plugin.settings.auto_sync) then return end
        if not Network:isConnected() then return "paused" end
        return step(client, state, current)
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
            if reason == "denied" then s.auto, s.allowed, s.scan = false, false, nil end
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
        Network:runWhenConnected(function()
            if plugin:isLoggedIn() and Index.key(plugin:newClient()) == key then run(plugin, client, true) end
        end)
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

function Sync.menu(plugin)
    if not plugin:isLoggedIn() then return plugin:openSignIn() end
    local client, dialog = plugin:newClient(), require("bookorbit_dialog_ui")
    local key = Index.key(client)
    local state, localPage = Index.load(client), Reader.recent()
    local function modify(action)
        if not plugin:isLoggedIn() or Index.key(plugin:newClient()) ~= key then return end
        Index.transaction(client, action)
        Sync.menu(plugin)
    end
    local function request(rebuild)
        if localPage.reason then return Toast.error(message(localPage.reason)) end
        if (state.retry or 0) > os.time() and state.rateLimited then return Toast.error(_("Please wait before retrying.")) end
        local function begin()
            if not plugin:isLoggedIn() or Index.key(plugin:newClient()) ~= key or active[key] then return end
            Index.transaction(client, function(s)
                if not s.scan or rebuild or not s.allowed then s.scan = newScan(rebuild or not s.allowed, not s.allowed) end
                if s.reason == "drop" and s.scan.signature == Reader.signature() then s.scan.confirmDrop = true end
                s.allowed, s.reason, s.failed = true, nil, nil
            end)
            run(plugin, client, true)
        end
        if state.allowed and state.reason ~= "drop" and not rebuild then return begin() end
        dialog.confirm{
            title = state.reason == "drop" and _("Confirm missing words?") or _("Import vocabulary?"),
            text = client.username .. " · " .. client.server_url .. "\n" .. _("On this reader") .. " · " .. localPage.total .. "\n"
                .. _("This includes words and titles from every book and anyone sharing this reader.")
                .. (state.context and "\n" .. _("Include selected text and passages") or "")
                .. (state.counters and "\n" .. _("Include device counters") or "")
                .. (state.reason == "drop" and "\n" .. _("Missing words stay in BookOrbit.") or ""),
            ok_label = _("Continue"), on_ok = begin,
        }
    end
    local function toggle(field)
        return function()
            modify(function(s)
                s[field] = not s[field]
                if field ~= "auto" then s.allowed, s.scan, s.auto = false, nil, false end
            end)
        end
    end
    local function flag(value) return value and _("On") or _("Off") end
    local progress = state.scan and state.scan.scanned or 0
    local rows = {}
    if active[key] then
        rows[1] = { label = _("Stop syncing"), sub = tostring(progress), run = function()
            active[key] = nil
            modify(function(s) s.auto = false end)
        end }
    else
        rows = {
            { label = state.scan and _("Retry") or _("Sync vocabulary"), sub = state.reason and message(state.reason) or _("On this reader") .. " · " .. tostring(localPage.total or 0), run = function() request(false) end },
            { label = _("Include selected text and passages"), sub = flag(state.context), run = toggle("context") },
            { label = _("Include device counters"), sub = flag(state.counters), run = toggle("counters") },
            { label = _("Auto-sync"), sub = flag(state.auto), disabled = not state.last or not state.allowed or not plugin.settings.auto_sync, run = toggle("auto") },
            { label = _("Resend all words"), run = function() request(true) end },
        }
    end
    local last = state.last and os.date("%x %H:%M", state.last) or _("Never")
    dialog.actions{ title = _("Vocabulary"), sub = last .. "\n" .. _("Imported / updated / skipped / failed") .. "  "
        .. table.concat({state.inserted or 0, state.updated or 0, state.skipped or 0, state.failed or 0}, " / "), rows = rows }
end

return Sync
