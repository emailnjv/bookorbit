local NetworkMgr = require("ui/network/manager")
local UIManager = require("ui/uimanager")
local Capabilities = require("bookorbit_capabilities")
local Outbox = require("bookorbit_article_outbox")
local Toast = require("bookorbit_toast")
local _ = require("bookorbit_gettext")

local Sync = {}

local function schedule(plugin, delay)
    if plugin.article_retry then UIManager:unschedule(plugin.article_retry) end
    plugin.article_retry = nil
    if not delay or not plugin.settings.auto_sync then return end
    plugin.article_retry = function()
        plugin.article_retry = nil
        plugin:syncArticles("retry")
    end
    UIManager:scheduleIn(delay, plugin.article_retry)
end

function Sync.request(plugin, source, priority)
    local manual = source == "manual"
    local client = plugin:newClient()
    local queue = Outbox.forAccount(client)
    local function current()
        return plugin:isLoggedIn() and Outbox.forAccount(plugin:newClient()) == queue
    end
    local tried = {}
    local submit
    local function drain()
        if not current() or not NetworkMgr:isConnected() then return end
        local supported = Capabilities.supports(client, "catalogArticles")
        if not supported then
            if supported == nil then schedule(plugin, 60) end
            return
        end
        local paused = false
        for i = 1, 12 do
            if not current() or not NetworkMgr:isConnected() then return end
            local id, field, edit = queue:nextEdit(manual, tried)
            if not id then break end
            local result, err = client:catalogEditArticle(id, field, edit)
            if not current() then return end
            if not queue:finish(id, field, edit, result, err) then
                Toast.error(_("Could not save article changes."))
                return
            end
            local entry = queue.items[id]
            if entry[field] and entry[field].attempts then tried[entry[field]] = true end
            if plugin.catalog_browser then
                if err == 401 or err == 403 then plugin.catalog_browser.articles_denied = true end
                plugin.catalog_browser:articlesChanged()
            end
            if not result and (err == 401 or err == 403 or type(err) ~= "number" or err >= 500) then paused = true; break end
        end
        local id, _field, _edit, delay = queue:nextEdit(false, {})
        local _count, blocked = queue:count()
        if blocked > 0 and (manual or source == "edit") then
            Toast.error(_("Some article changes could not sync. Check access and retry sync."))
        end
        if manual and not paused and queue:nextEdit(true, tried) then
            UIManager:scheduleIn(1, function() if current() then submit() end end)
        else
            schedule(plugin, paused and 30 or (id and 2 or delay))
        end
    end
    submit = function()
        plugin:submitSyncJob{
            family = "article_sync", source = source, label = _("Article changes"),
            priority = manual and priority.manual or priority.auto, interactive = false, run = drain,
        }
    end
    if NetworkMgr:isConnected() then submit()
    elseif manual then NetworkMgr:runWhenConnected(submit) end
end

return Sync
