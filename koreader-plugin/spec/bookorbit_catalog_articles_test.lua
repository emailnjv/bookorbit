package.path = "koreader-plugin/bookorbit.koplugin/?.lua;" .. package.path
local online, allowed = true, true
local cache, requests, picks = {}, {}, {}
local account = "one"
package.loaded["bookorbit_gettext"] = function(s) return s end
package.loaded["ffi/util"] = { template = function(s, arg) return (s:gsub("%%1", arg)) end }
package.loaded["ui/network/manager"] = { isConnected = function() return online end }
package.loaded["bookorbit_toast"] = { error = error }
package.loaded["bookorbit_dialog_ui"] = { choose = function(options) options.on_pick(table.remove(picks, 1)) end }
package.loaded["bookorbit_capabilities"] = { cached = function() return { catalogArticles = allowed } end }
package.loaded["bookorbit_catalog_util"] = { parseIsoTimestamp = function() return os.time() end }
package.loaded["bookorbit_delivery"] = { key = function() return account end }
package.loaded["bookorbit_board_colour"] = { normalize = function() return "ink" end }
package.loaded["bookorbit_list_cache"] = {
    key = function(user, q) return user .. q.articleFilter .. tostring(q.before) end,
    get = function(key) return cache[key] end,
    put = function(key, page) cache[key] = { body = page } end,
}
local Outbox = require("bookorbit_article_outbox")
local queue = Outbox.new({}, function() return true end)
Outbox.forAccount = function() return queue end

local function article(id, favorite)
    return { bookId = id, fileId = id + 100, title = "Article " .. id, favorite = favorite, archived = false,
        archivedVersion = 1, favoriteVersion = 1, thumbnailUrl = "test" }
end
local client = {}
function client:catalogArticles(filter, limit, before)
    assert(online)
    table.insert(requests, { filter, limit, before })
    local a = article(before and 1 or 7, filter == "favorites")
    return { connected = true, canDownload = true, articles = { a }, nextBefore = not before and 7 or nil }
end
function client:catalogArticle(id)
    assert(online)
    local a = article(id, true)
    a.tags = { "Design" }
    return { canDownload = true, article = a, book = { title = a.title, id = id, files = { { id = a.fileId } } } }
end
local menu = {
    client = client, settings = {}, board_edit = {}, listEnsureCapabilities = function() end,
    updateItems = function() end, isOnDevice = function() return true end,
    fetch = function(_, _, fn) return fn() end, runConnected = function(_, fn) assert(online); fn() end,
    fetchDeliveryPreference = function() return "original" end,
    switchTo = function(self, _, items, context) self.current_context, self.item_table = context, items end,
    dashboardCache = function(self) return self.dashboard end,
    cacheBookDetail = function(self, d) self.cached = d end,
    cachedBookDetail = function(self) return self.cached end,
    showBookDetail = function(self, d) self.current_context = { kind = "detail", detail = d } end,
}
require("bookorbit_catalog_articles").install(menu)
local first = { type = "articles", props = {} }
local second = { type = "articles", props = {} }
picks = { 1, 2, 2, 3 }
menu:configureArticles(first)
menu:configureArticles(second)
local Store = require("bookorbit_board_store")
local saved = Store.withCustomPages({}, 4, { { items = { first, second } } }, false)
local pages = Store.pages({ catalog_board = saved }, 4, false, false)
assert(pages[1].base[1].props.filter == "unread" and pages[1].base[1].props.layout == "detailed")
assert(pages[1].base[2].props.filter == "favorites" and pages[1].base[2].props.layout == "thumbnail")
local filters = { unread = false, favorites = true }
local previews = menu:fetchArticlePreviews(filters)
menu.dashboard = {boardArticles = previews}
assert(#requests == 2 and previews.unread.articles[1].id == 7)
assert(#menu:articlePreview(previews.unread, "unread") == 1)
account = "two"
local rows, usable = menu:articlePreview(previews.unread, "unread")
assert(#rows == 0 and not usable, "another account's cache must not look like an empty list")
account = "one"
menu.dashboard.articlesAllowed = false
rows, usable = menu:articlePreview(previews.unread, "unread")
assert(not usable and #rows == 0)
menu.dashboard.articlesAllowed = true
menu:loadArticles(first.props.filter)
assert(menu.current_context.filter == "unread")
menu:articleAction(menu.item_table[#menu.item_table])
assert(menu.current_context.before == 7 and menu.item_table[3].article.bookId == 1)
menu:articleAction(menu.item_table[2])
assert(menu.current_context.before == nil)
picks = { 2 }
menu:articleAction(menu.item_table[1])
assert(menu.current_context.filter == "favorites" and first.props.filter == "unread")
menu:articleAction(menu.item_table[2])
assert(menu.current_context.detail.tags[1] == "Design")
online = false
rows, usable = menu:articlePreview(previews.unread, "unread")
assert(usable and rows[1].bookId == 7, "the current account's preview stays available offline")
menu:changeArticle("archived")
assert(menu.current_context.detail.article.pending)
rows, usable = menu:articlePreview(previews.unread, "unread")
assert(usable and #rows == 0, "pending archive edits can leave a usable, empty page")
menu:loadArticles("favorites")
assert(menu.item_table[2].article.archived and menu.item_table[2].article.pending)
menu:articleAction(menu.item_table[2])
assert(menu.current_context.detail.article.archived)
menu:changeArticle("favorite")
assert(#menu:articlePreview(previews.favorites, "favorites") == 0)
menu:loadArticles("all")
assert(menu.current_context.stale and menu.item_table[2].kind == "noop", "an uncached filter stays navigable offline")
picks = { 3 }
menu:articleAction(menu.item_table[1])
assert(menu.current_context.stale and menu.item_table[2].article.archived, "offline actions populate another filter")
online, allowed = true, false
assert(not menu:articlesAvailable())
local count = #requests
menu:fetchArticlePreviews(filters)
assert(count == #requests, "old servers get no article requests")
print("bookorbit_catalog_articles_test.lua: ok")
