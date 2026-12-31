local _ = require("bookorbit_gettext")
local T = require("ffi/util").template
local NetworkMgr = require("ui/network/manager")
local Capabilities = require("bookorbit_capabilities")
local Delivery = require("bookorbit_delivery")
local Outbox = require("bookorbit_article_outbox")
local Toast = require("bookorbit_toast")
local Articles = {}

local filters = { "unread", "favorites", "archived", "all" }
local small_layouts = { "preview", "shortcut" }
local medium_layouts = { "detail", "pair", "shortcut" }
local large_layouts = { "compact", "detailed", "thumbnail" }
local labels = {
    unread = _("Unread"), favorites = _("Favorites"), archived = _("Archived"), all = _("All"),
    preview = _("Article preview"), shortcut = _("List shortcut"),
    detail = _("Detailed preview"), pair = _("Two article previews"),
    compact = _("Compact"), detailed = _("Detailed"), thumbnail = _("Thumbnail"),
}

local function choose(title, keys, selected, callback)
    local options = {}
    for i, key in ipairs(keys) do options[i] = { label = labels[key], selected = selected == key } end
    require("bookorbit_dialog_ui").choose{
        title = title, options = options, on_pick = function(i) callback(keys[i]) end,
    }
end

function Articles:chooseArticleLayout(item, callback)
    local layouts = large_layouts
    if item.rh == 1 then layouts = item.cw == 1 and small_layouts or medium_layouts end
    choose(_("Article layout"), layouts, item.props.layout, callback)
end

function Articles:configureArticles(item, on_add)
    local edit = self.board_edit
    choose(_("Article filter"), filters, item.props.filter, function(filter)
        if self.board_edit ~= edit then return end
        self:chooseArticleLayout(item, function(layout)
            if self.board_edit ~= edit then return end
            item.props.filter, item.props.layout = filter, layout
            if on_add then return on_add() end
            edit.changed = true
            self:updateItems(nil, true)
        end)
    end)
end

function Articles:articlesAvailable()
    local caps = Capabilities.cached(self.client)
    local cached = self:dashboardCache()
    if self.articles_denied or (cached and cached.articlesAllowed == false) then return false end
    if caps then return caps.catalogArticles == true end
    return cached and cached.articlesAllowed == true
end

local function supported(self)
    self:listEnsureCapabilities()
    local caps = Capabilities.cached(self.client)
    return caps and caps.catalogArticles == true
end

local function trackPage(self)
    local client, context = self.client, self.current_context
    return function()
        return not self.catalog_closed and self.client == client and self.current_context == context
    end
end

local function stamp(body)
    local server = require("bookorbit_catalog_util").isoToEpoch(body.serverTime)
    body.saved = os.time()
    body.offset = server and server - body.saved
end

local function preparePage(body)
    stamp(body)
    for _, a in ipairs(body.articles) do
        a.id, a.hasCover = a.bookId, a.thumbnailUrl ~= nil
        a.saved, a.offset, a.canDownload = body.saved, body.offset, body.canDownload
    end
    return body
end

function Articles:fetchArticlePreviews(requested, cached, opts)
    if not next(requested) then return end
    local pages = {}
    local account = Delivery.key(self.client)
    if not supported(self) then
        if not Capabilities.cached(self.client) and cached then return cached.boardArticles end
        return pages
    end
    for filter, thumbnails in pairs(requested) do
        if opts and opts.is_current and not opts.is_current() then return end
        local body, err = self:fetch(_("Updating Home…"), function()
            return self.client:catalogArticles(filter, 10)
        end, opts)
        if opts and opts.is_current and not opts.is_current() then return nil, "cancelled" end
        if body then
            self.articles_denied = false
            body.account, body.thumbnails = account, thumbnails
            pages[filter] = preparePage(body)
        elseif err == 401 or err == 403 then
            self.articles_denied = true
            return {}
        elseif err == "cancelled" then
            return nil, err
        elseif cached and cached.boardArticles and cached.boardArticles[filter] and cached.boardArticles[filter].account == account then
            pages[filter] = cached.boardArticles[filter]
        end
    end
    return pages
end

function Articles:articlePreview(page, filter)
    if page.account ~= Delivery.key(self.client) or not self:articlesAvailable() then return {}, false end
    if not page.connected then return {}, true end
    return Outbox.forAccount(self.client):rows(page, filter), true
end

function Articles:articleItems(context)
    local filter = context.filter
    local items = {
        { text = _("Filter"), mandatory = labels[filter], kind = "article-filter" },
    }
    if context.before then table.insert(items, { text = _("Previous articles"), kind = "article-prev" }) end
    local rows = Outbox.forAccount(self.client):rows(context.body, filter, context.before)
    for _i, a in ipairs(rows) do
        local info = {}
        if a.pending then table.insert(info, _("Pending")) end
        if a.favorite then table.insert(info, "★") end
        if a.archived then table.insert(info, _("Archived")) end
        if not self:isOnDevice(a) then table.insert(info, "↓")
        elseif a.progressPercentage then table.insert(info, math.floor(a.progressPercentage) .. "%") end
        table.insert(items, { text = a.title, mandatory = table.concat(info, " "), kind = "article", article = a })
    end
    if #rows == 0 then
        table.insert(items, { text = context.stale and _("No cached articles in this filter.") or _("No articles in this filter."), kind = "noop" })
    end
    if context.body.nextBefore then table.insert(items, { text = _("More articles"), kind = "article-next" }) end
    return items
end

function Articles:loadArticles(filter, before, history, push, opts)
    if self.articles_denied then return Toast.error(_("Article access denied.")) end
    local isCurrent = trackPage(self)
    local store = self:offlineStore()
    local function show(body, stale)
        local context = { kind = "articles", filter = filter, before = before, history = history or {},
            title = T(_("Articles · %1"), labels[filter]), subtitle = stale and _("Offline cache") or "",
            body = body, stale = stale }
        self:switchTo(context.title, self:articleItems(context), context, push ~= false)
    end
    local function offline()
        if self.articles_denied then return false end
        local saved = store:articlePage(filter, before)
        if saved then show(saved, true); return true end
        local dashboard = self:dashboardCache() or {}
        local page = not before and dashboard.boardArticles and dashboard.boardArticles[filter]
        if page and page.account == Delivery.key(self.client) then show(page, true); return true end
        if not before then
            local body = { articles = {} }
            if #Outbox.forAccount(self.client):rows(body, filter) > 0 then show(body, true); return true end
        end
        return false
    end
    self:askOrAnswer(function()
        local available = supported(self)
        if not isCurrent() then return end
        if not available then
            if Capabilities.cached(self.client) or not offline() then Toast.error(_("Articles require a compatible BookOrbit server.")) end
            return
        end
        local body, err = self:fetch(_("Loading articles…"), function() return self.client:catalogArticles(filter, 15, before) end, opts)
        if not isCurrent() then return end
        if not body then
            if err == "cancelled" then return end
            if err == 403 or err == 401 then self.articles_denied = true end
            if (type(err) == "number" and err < 500) or not offline() then self:showServerError(err) end
            return
        end
        self.articles_denied = false
        if not body.connected then return Toast.error(_("Connect Wallabag in BookOrbit to see articles.")) end
        preparePage(body)
        store:putArticlePage(filter, before, body)
        show(body, false)
    end, function()
        if not offline() then show({ articles = {} }, true) end
    end, opts)
end

function Articles:articleAction(item)
    local c = self.current_context
    if item.kind == "article" then
        self:openArticle(item.article)
    elseif item.kind == "article-filter" then
        choose(_("Article filter"), filters, c.filter, function(filter) self:loadArticles(filter, nil, nil, false) end)
    else
        if item.kind == "article-next" then
            local history = { before = c.before, previous = c.history }
            self:loadArticles(c.filter, c.body.nextBefore, history, false)
        else
            self:loadArticles(c.filter, c.history.before, c.history.previous, false)
        end
    end
end

local function articleDetail(self, detail, a, stale)
    local copy = {}
    for k, v in pairs(detail) do copy[k] = v end
    copy.article = Outbox.forAccount(self.client):overlay(a)
    copy.tags = a.tags or detail.tags or {}
    if not a.canDownload then copy.files = {} end
    self:showBookDetail(copy, { stale = stale })
end

function Articles:openArticle(a, opts)
    if self.articles_denied then return Toast.error(_("Article access denied.")) end
    local isCurrent = trackPage(self)
    local function offline()
        local cached = self:cachedBookDetail(a.bookId)
        local article = cached and cached.article
        if not article or (a.saved or 0) >= (article.saved or 0) then article = a end
        articleDetail(self, cached or { id = a.bookId, title = a.title, publisher = a.publisher, publishedDate = a.publishedDate,
            progressPercentage = a.progressPercentage, authors = {}, files = {}, hasCover = a.hasCover, formats = { "epub" } }, article, true)
    end
    self:askOrAnswer(function()
        local available = supported(self)
        if not isCurrent() then return end
        if not available then
            if Capabilities.cached(self.client) then return Toast.error(_("Articles require a compatible BookOrbit server.")) end
            return offline()
        end
        local variant, delivery_err = self:fetchDeliveryPreference(nil, nil, opts)
        if not isCurrent() then return end
        if delivery_err == "cancelled" then return end
        if delivery_err then return offline() end
        local body, err = self:fetch(_("Opening article…"), function() return self.client:catalogArticle(a.bookId, variant) end, opts)
        if not isCurrent() then return end
        if not body then
            if err == "cancelled" then return end
            if type(err) ~= "number" or err >= 500 then return offline() end
            if err == 403 or err == 401 then self.articles_denied = true end
            return self:showServerError(err)
        end
        stamp(body)
        local row = body.article
        row.id, row.hasCover = row.bookId, row.thumbnailUrl ~= nil
        row.saved, row.offset, row.canDownload = body.saved, body.offset, body.canDownload
        body.book.article = row
        self:cacheBookDetail(body.book)
        articleDetail(self, body.book, row, false)
    end, offline, opts)
end

function Articles:changeArticle(field)
    local a = self.current_context.detail.article
    if not a or self.articles_denied then return Toast.error(_("Article access denied.")) end
    local now = os.time()
    local when
    if a.offset and a.saved and now >= a.saved and now - a.saved <= 7 * 86400 then
        when = os.date("!%Y-%m-%dT%H:%M:%SZ", now + a.offset)
    end
    if not Outbox.forAccount(self.client):enqueue(a, field, not a[field], when) then
        return Toast.error(_("Could not save article changes."))
    end
    self:articlesChanged()
    if NetworkMgr:isConnected() then self._manager:syncArticles("edit") end
end

function Articles:articlesChanged()
    local c = self.current_context or {}
    if c.kind == "detail" and c.detail.article then
        c.detail.article = Outbox.forAccount(self.client):overlay(c.detail.article)
        self:updateItems(nil, true)
    elseif c.kind == "articles" then
        self.item_table = self:articleItems(c)
        self:updateItems()
    elseif c.kind == "dashboard" then
        self:updateItems(nil, true)
    end
end

function Articles.install(Catalog)
    for key, fn in pairs(Articles) do
        if key ~= "install" then Catalog[key] = fn end
    end
end

return Articles
