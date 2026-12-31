package.path = "koreader-plugin/bookorbit.koplugin/?.lua;koreader-plugin/spec/?.lua;koreader-plugin/spec/helpers/?.lua;" .. package.path
local online, allowed = true, true
local requests, picks = {}, {}
package.loaded["bookorbit_gettext"] = function(s) return s end
package.loaded["ffi/util"] = { template = function(s, arg) return (s:gsub("%%1", arg)) end }
package.loaded["ui/network/manager"] = { isConnected = function() return online end }
package.loaded["bookorbit_toast"] = { error = error }
package.loaded["bookorbit_dialog_ui"] = { choose = function(options) options.on_pick(table.remove(picks, 1)) end }
package.loaded["bookorbit_capabilities"] = { cached = function() return { catalogArticles = allowed } end }
package.loaded["document/documentregistry"] = {}
package.loaded["util"] = {}
package.loaded["bookorbit_board_colour"] = { normalize = function() return "ink" end }
local sqlite = require("helpers/real_sqlite")()
local fs = require("helpers/temp_filesystem").new()
package.loaded["datastorage"] = { getSettingsDir = function() return fs.path end }
package.loaded["libs/libkoreader-lfs"] = { attributes = function(path, attr) return fs:attributes(path, attr) end }
package.loaded["logger"] = { warn = function(_, err) if sqlite then error(err) end end }
package.loaded["rapidjson"] = require("helpers/tiny_json")
package.loaded["ffi/sha2"] = { md5 = function(key) return key end }
require("bookorbit_catalog_util")
require("bookorbit_offline_store")
local Outbox = require("bookorbit_article_outbox")
local queue = Outbox.new({}, function() return true end)
Outbox.forAccount = function() return queue end

local function article(id, favorite)
    return { bookId = id, fileId = id + 100, title = "Article " .. id, favorite = favorite, archived = false,
        archivedVersion = 1, favoriteVersion = 1, thumbnailUrl = "test" }
end
local client = { username = "one", serverTime = "2026-07-01T12:00:00.123Z" }
local function checkServerTime(article)
    assert(article.saved + article.offset == 1782907200, "article edits must use the server's UTC clock")
end
function client:catalogArticles(filter, limit, before)
    assert(online)
    table.insert(requests, { filter, limit, before })
    local a = article(before and 1 or 7, filter == "favorites")
    return { serverTime = self.serverTime, connected = true, canDownload = true, articles = { a }, nextBefore = not before and 7 or nil }
end
function client:catalogDashboard()
    return { continueReading = {}, articlesAllowed = true }
end
function client:catalogArticle(id)
    assert(online)
    local a = article(id, true)
    a.tags = { "Design" }
    return { serverTime = self.serverTime, canDownload = true, article = a, book = { title = a.title, id = id, files = { { id = a.fileId } } } }
end
local menu = {
    client = client, settings = {}, board_edit = {}, listEnsureCapabilities = function() end,
    updateItems = function() end, isOnDevice = function() return false end, onDeviceBookPath = function() end,
    fetch = function(_, _, fn) return fn() end, runConnected = function(_, fn) assert(online); fn() end,
    fetchDeliveryPreference = function() return "original" end,
    switchTo = function(self, _, items, context) self.current_context, self.item_table = context, items end,
    persistSetting = function(self, key, value) self.settings[key] = value end,
    showBookDetail = function(self, d) self.current_context = { kind = "detail", detail = d } end,
}
require("bookorbit_catalog_articles").install(menu)
require("bookorbit_catalog_dashboard").install(menu)
require("helpers/offline_catalog")(menu)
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
function menu:boardSources() return {}, {}, filters end
local _, home = menu:dashboardRootFetch()
local previews = home.dashboard.boardArticles
assert(#requests == 2 and requests[1][2] == 10 and previews.unread.articles[1].id == 7)
checkServerTime(previews.unread.articles[1])
assert(#menu:articlePreview(previews.unread, "unread") == 1)
client.username = "two"
local rows, usable = menu:articlePreview(previews.unread, "unread")
assert(#rows == 0 and not usable, "another account's cache must not look like an empty list")
client.username = "one"
home.dashboard.articlesAllowed = false
rows, usable = menu:articlePreview(previews.unread, "unread")
assert(not usable and #rows == 0)
home.dashboard.articlesAllowed = true
menu.settings.catalog_dashboard_cache = nil
menu:loadArticles(first.props.filter)
assert(menu.current_context.filter == "unread" and not menu.current_context.stale and requests[3][2] == 15)
checkServerTime(menu.item_table[2].article)
menu:articleAction(menu.item_table[#menu.item_table])
assert(menu.current_context.before == 7 and menu.item_table[3].article.bookId == 1)
if sqlite then
    online = false
    client.username = "two"
    menu:resetOffline()
    menu:loadArticles("unread", 7)
    assert(menu.item_table[3].kind == "noop", "a different account cannot read the stored page")
    client.username = "one"
    menu:resetOffline()
    menu:loadArticles("unread", 7)
    assert(menu.current_context.stale and menu.item_table[3].article.bookId == 1, "a cached second page survives reopening")
    online = true
end
menu:articleAction(menu.item_table[2])
assert(menu.current_context.before == nil)
picks = { 2 }
menu:articleAction(menu.item_table[1])
assert(menu.current_context.filter == "favorites" and first.props.filter == "unread")
menu:articleAction(menu.item_table[2])
assert(menu.current_context.detail.tags[1] == "Design")
checkServerTime(menu.current_context.detail.article)
menu.settings.catalog_dashboard_cache = home.dashboard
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
online = true
local fetch = menu.fetch
function menu:fetch(_, fn, opts)
    assert(opts.invisible)
    local body = fn()
    self.current_context = home
    return body
end
menu:loadArticles("archived", nil, nil, false, { invisible = true })
assert(menu.current_context == home, "a reconnect response must not reopen a list the reader left")
menu.fetch = fetch
allowed = false
assert(not menu:articlesAvailable())
local count = #requests
menu:fetchArticlePreviews(filters)
assert(count == #requests, "old servers get no article requests")
fs:cleanup()
print("bookorbit_catalog_articles_test.lua: ok")
