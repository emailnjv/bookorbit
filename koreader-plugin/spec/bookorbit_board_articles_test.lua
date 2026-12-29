package.path = "koreader-plugin/bookorbit.koplugin/?.lua;" .. package.path

local dialog, message
local screen = { w = 600, h = 800, dpi = 167 }
function screen:getWidth() return self.w end
function screen:getHeight() return self.h end
function screen:getDPI() return self.dpi end
local widget = {}
function widget:extend(o) return setmetatable(o or {}, { __index = self }) end
function widget:new(o) return self:extend(o) end
function widget:getSize() return self.dimen end
for _, name in ipairs({
    "ui/geometry", "ui/gesturerange", "ui/widget/container/inputcontainer", "ui/widget/container/centercontainer",
    "ui/widget/container/framecontainer", "ui/widget/container/leftcontainer", "ui/widget/container/rightcontainer",
    "ui/widget/container/widgetcontainer", "ui/widget/horizontalgroup", "ui/widget/horizontalspan",
    "ui/widget/overlapgroup", "ui/widget/textboxwidget", "ui/widget/textwidget", "ui/widget/verticalgroup",
    "ui/widget/verticalspan", "ui/widget/widget",
}) do package.loaded[name] = widget:extend{} end
for _, name in ipairs({
    "ui/event", "ui/network/manager", "ui/uimanager", "ui/bidi", "ui/renderimage", "ui/font", "ffi/blitbuffer",
    "datetime", "bookorbit_board_icons", "bookorbit_delivery", "bookorbit_capabilities",
}) do package.loaded[name] = {} end
package.loaded["device"] = { screen = screen, hasFrontlight = function() return false end }
package.loaded["bookorbit_catalog_widgets"] = { focusable = function(child) return child end }
package.loaded["bookorbit_gettext"] = function(s) return s end
package.loaded["ffi/util"] = { template = function(s) return s end }
package.loaded["logger"] = { warn = function(...) error(table.concat({ ... }, " ")) end }
package.loaded["bookorbit_dialog_ui"] = { choose = function(opts) assert(not dialog); dialog = opts end }
package.loaded["bookorbit_toast"] = { error = function(s) message = s end }
package.loaded["bookorbit_board_data"] = { pctLabel = function(a) return a.progressPercentage .. "%" end }

local Edit = require("bookorbit_board_edit")
local Layout = require("bookorbit_board_layout")
local Store = require("bookorbit_board_store")
local Metrics = require("bookorbit_board_metrics")
local UI = require("bookorbit_board_ui")
-- Use the real stacks, size checks, tile actions and hit areas with approximate
-- font widths. KOReader supplies the font engine and paints the final pixels.
local Colour = require("bookorbit_board_colour")
package.loaded["ffi/blitbuffer"].ColorRGB32 = function(r, g, b) return { r, g, b } end
package.loaded["ui/bidi"].auto = function(s) return s end
Metrics.face = function(s) return s end
local function box(w, h) return widget:new{ dimen = { w = w or 0, h = h or 0 } } end
UI.space, UI.rect = box, box
UI.box = function(o) return box(o.w, o.h) end
UI.icon = function(_, size) return box(size, size) end
local labels
local function textWidget(_, o)
    local width = math.ceil(#o.text * Metrics.fs(o.face) * 0.52)
    local lines = o.width and math.max(1, math.ceil(width / o.width)) or 1
    local h = o.height or (o.width and lines * Metrics.lh(o.face) or Metrics.lh1(o.face))
    local node = box(o.width or math.min(width, o.max_width or width), h)
    function node:free() end
    function node:isTruncated() return o.max_width and width > o.max_width end
    return node
end
package.loaded["ui/widget/textboxwidget"].new = textWidget
package.loaded["ui/widget/textwidget"].new = textWidget
local originalText = UI.text
UI.text = function(value, opts)
    labels[value] = true
    return originalText(value, opts)
end

local menu = { settings = {}, updateItems = function() end }
require("bookorbit_catalog_board").install(menu)
require("bookorbit_catalog_articles").install(menu)

local entry
for _, e in ipairs(Edit.LIBRARY) do
    if e.type == "articles" then
        assert(not entry and e.tab == "library")
        entry = e
    end
end
local g = { cols = 4, min_row = 84, max_row = 150, gap = 10, avail = 178 }
function menu:boardGeometry() return g end
local function start(items)
    menu.board_edit = { sheet = true, pages = { { items = items } }, cols = g.cols }
    dialog, message = nil, nil
    return menu.board_edit
end
local function add()
    menu:boardEditRun{ kind = "edit-add" }
    menu:boardEditRun{ kind = "sheet-add", entry = entry }
end
local function resize(code)
    menu:boardEditRun{ kind = "edit-size", code = code }
end
local function pick(label)
    local pending = assert(dialog, "no prompt for " .. label)
    dialog = nil
    for i, option in ipairs(pending.options) do
        if option.label == label or option.label:sub(1, #label + 1) == label .. " " then
            return pending.on_pick(i)
        end
    end
    error("missing choice " .. label)
end
local function sizes(expected)
    add()
    assert(dialog.title == "Size" and #dialog.options == #expected)
    for i, name in ipairs(expected) do assert(dialog.options[i].label:sub(1, #name) == name) end
    dialog = nil
end

local function block(cw, rh) return { type = "clock", cw = cw, rh = rh } end
local full = start({ block(4, 2) })
add()
assert(not dialog and full.sheet and message:find("full") and not full.changed)
start({ block(4, 1), block(3, 1) })
sizes({ "Small" })
start({ block(4, 1), block(2, 1) })
sizes({ "Small", "Medium" })
start({ block(1, 1), block(2, 2), block(1, 1) })
sizes({ "Small" })
g.cols = 2
start({})
sizes({ "Small", "Medium", "Large" })
g.cols = 4
local items = {}
local edit = start(items)
sizes({ "Small", "Medium", "Large", "Extra large" })
for _, answers in ipairs({ {}, { "Medium" }, { "Medium", "Favorites" } }) do
    add()
    for _, answer in ipairs(answers) do pick(answer) end
    assert(dialog and edit.sheet and not edit.changed and not edit.selected and #items == 0)
    dialog = nil
end
add()
pick("Medium")
pick("Favorites")
g.avail = 80
pick("Two article previews")
assert(message and edit.sheet and not edit.changed and #items == 0, "fit checked after last choice")
g.avail = 178
add()
pick("Medium")
pick("Favorites")
pick("Two article previews")
assert(items[1].props.layout == "pair" and edit.selected == 1 and not edit.sheet)
local first = items[1]
resize("S")
assert(#dialog.options == 2 and items[1] == first)
dialog = nil
resize("S")
pick("List shortcut")
assert(items[1].props.filter == "favorites" and items[1].props.layout == "shortcut")
add()
pick("Small")
pick("Unread")
pick("Article preview")
assert(items[2].props.layout == "preview" and items[1].props.layout == "shortcut")
edit.selected = 1
resize("M")
assert(not dialog and items[1].props.layout == "pair")
local settings = { catalog_board = Store.withCustomPages({}, 4, edit.pages, false) }
settings.catalog_board = Store.withCustomPages(settings, 4, { { items = { block(1, 1) } } }, true)
menu.settings = settings
items = menu:boardEditablePages(g)[1].items
assert(items[1].props ~= edit.pages[1].items[1].props, "restart loads a fresh copy")
assert(Store.pages(settings, 4, false, true)[1].base[1].type == "clock")
edit = start(items)
edit.selected = 1
resize("S")
assert(not dialog and items[1].props.layout == "shortcut" and items[1].props.filter == "favorites")
resize("M")
assert(not dialog and items[1].props.layout == "pair")
menu:boardEditRun{ kind = "edit-articles" }
pick("All")
dialog = nil
assert(items[1].props.filter == "favorites")
menu:boardEditRun{ kind = "edit-articles" }
pick("Archived")
pick("Detailed preview")
resize("S")
assert(items[1].props.layout == "shortcut" and items[1].props.filter == "archived")
resize("M")
assert(items[1].props.layout == "detail" and items[2].props.filter == "unread")
message = nil
resize("XL")
assert(message and not dialog and items[1].props.layout == "detail", "too large for this page")
resize("L")
g.avail = 84
pick("Thumbnail")
assert(items[1].rh == 1)
g.avail = 178
resize("L")
pick("Compact")
assert(items[1].props.layout == "compact")

for _, previous in ipairs({ "L", "XL" }) do
    local cw, rh = Layout.sizeDims(previous, 4)
    items = { { type = "articles", cw = cw, rh = rh, props = { filter = "favorites", layout = "thumbnail" } } }
    edit = start(items)
    edit.selected = 1
    resize("M")
    pick("Two article previews")
    resize(previous)
    assert(not dialog and items[1].props.layout == "thumbnail")
    resize(previous == "L" and "XL" or "L")
    pick("Detailed")
    resize(previous)
    assert(not dialog and items[1].props.layout == "thumbnail")
end

local function requests()
    menu.settings.catalog_board = Store.withCustomPages({}, 4, edit.pages, false)
    menu.settings.catalog_board.started = true
    local _, _, articles = menu:boardSources()
    assert(next(articles) == "favorites" and not next(articles, "favorites"))
    return articles.favorites
end
assert(requests())
resize("M")
add()
pick("Small")
pick("Favorites")
pick("List shortcut")
assert(requests() == false, "a remembered thumbnail choice is inactive")
edit.selected = 1
g.avail = 272
resize("XL")
assert(requests(), "only an active thumbnail layout needs covers")

local a = { title = string.rep("A long article title ", 12), publisher = "Publisher", progressPercentage = 17 }
local b = { title = string.rep("Another title ", 20) }
local function draw(cols, mode, filter, page, flags)
    local d = flags or {}
    d.articles, d.continue_reading = { [filter] = page }, {}
    local item = { type = "articles", cw = cols, rh = 1, props = { filter = filter, layout = mode }, index = 1 }
    item.action = menu:boardItemAction(item, d)
    local w = Layout.spanWidth(g, 0, cols)
    labels = {}
    local fits, tile, problem, detail = UI.fits(function()
        return menu:boardBuildTile({ d = d, colour = "tinted", tiles = "outline", menu = menu }, item, w, g.min_row, false)
    end)
    assert(fits, table.concat({ mode, filter, tostring(problem or tile), tostring(detail) }, " "))
    assert(not labels["Could not draw this widget."])
    return tile
end

local function drawVocabulary(size)
    local cw, rh = Layout.sizeDims(size, g.cols)
    local row = { word = "café", before = "In the ", after = " today", sourceTitle = "Books" }
    local d = { continue_reading = {}, vocabulary = { rows = {row, row, row}, total = 1040 } }
    local item = {type = "vocabulary", cw = cw, rh = rh, index = 1}
    item.action = menu:boardItemAction(item, d)
    labels = {}
    local fits, tile, why, detail = UI.fits(function()
        return menu:boardBuildTile({ d = d, colour = "tinted", tiles = "outline", menu = menu }, item,
            Layout.spanWidth(g, 0, cw), rh*g.min_row + (rh-1)*g.gap, false)
    end)
    assert(fits and not labels["Could not draw this widget."], size .. " " .. tostring(why) .. " " .. tostring(detail))
    assert(labels["On this reader"] and labels[size == "S" and "1040" or "café"])
    assert(tile:actionAt().kind=="vocabulary")
    if rh>1 then assert(#tile.hits>0) end
end
local devices = {
    { 600, 800, 167 }, { 600, 800, 200 }, { 1072, 1448, 300 }, { 1264, 1680, 300 }, { 824, 1648, 300 },
    { 1404, 1872, 227 }, { 1860, 2480, 300 }, { 1080, 2400, 420 }, { 720, 1280, 320 }, { 1600, 2560, 320 },
}
local two = { connected = true, rows = { a, b } }
local one = { connected = true, rows = { b } }
local empty = { connected = true, rows = {} }
local cases = 0
menu.board_edit = nil
for _, device in ipairs(devices) do
    for _, landscape in ipairs({ false, true }) do
        screen.w, screen.h, screen.dpi = unpack(device)
        if landscape then screen.w, screen.h = screen.h, screen.w end
        for _, scale in ipairs(Metrics.UI_SCALES) do
            Metrics.setUserScale(scale)
            g = Layout.geometry(Metrics.px, screen.w, screen.h, Metrics.get().LW)
            labels = {}
            local bar = menu:boardEditBar({ type = "articles", cw = 1, rh = 1 }, 1, g)
            assert(bar:getSize().w <= g.w, "edit bar wider than grid at " .. scale)
            for _, colour in ipairs({ true, false }) do
                Colour._env = { colour = colour, eink = true }
                cases = cases + 1
                for _, code in ipairs({"S","M","L","XL"}) do drawVocabulary(code) end
                for _, filter in ipairs({ "unread", "favorites", "archived", "all" }) do
                    local small = draw(1, "preview", filter, two)
                    assert(labels[a.title] and not labels[b.title] and small:actionAt().article == a)
                    local detail = draw(2, "detail", filter, two)
                    assert(labels[a.title] and labels["Publisher"] and labels["17%"] and not labels[b.title])
                    assert(labels["View all"] and detail:actionAt().filter == filter and detail.hits[1].action.article == a)
                    local pair = draw(2, "pair", filter, two, { online = false })
                    assert(labels["View all"] and pair:actionAt().filter == filter and labels[a.title] and labels[b.title])
                    assert(#pair.hits == 2 and pair.hits[1].action.article == a and pair.hits[2].action.article == b)
                    for _, hit in ipairs(pair.hits) do
                        assert(hit:getSize().w >= Metrics.px(96) and hit:getSize().h >= Metrics.px(44))
                    end
                    for cols = 1, 2 do
                        local shortcut = draw(cols, "shortcut", filter, two)
                        assert(#shortcut.hits == 0 and shortcut:actionAt().filter == filter and not labels[a.title])
                    end
                end
                local single = draw(2, "pair", "favorites", one)
                assert(#single.hits == 1 and single.hits[1]:getSize().w == single:getSize().w)
                for cols = 1, 2 do
                    local mode = cols == 1 and "preview" or "pair"
                    draw(cols, mode, "unread", empty)
                    assert(labels[cols == 1 and "No articles" or "No articles in this filter."])
                    draw(cols, mode, "unread", nil, { online = false })
                    assert(labels.Offline)
                    draw(cols, mode, "unread", nil, { loading = true })
                    assert(labels[cols == 1 and "Loading…" or "Loading articles…"])
                    local denied = draw(cols, mode, "unread", nil, { articles_denied = true })
                    assert(labels[cols == 1 and "No access" or "Article access denied."])
                    assert(not denied:actionAt() and #denied.hits == 0 and not labels["View all"])
                    draw(cols, mode, "unread", { connected = false, rows = {} })
                    assert(labels[cols == 1 and "Connect Wallabag" or "Connect Wallabag in BookOrbit to see articles."])
                end
            end
        end
    end
end
local opened
function menu:articlesAvailable() return true end
function menu:loadArticles(filter) opened = filter end
function menu:openArticle(article) opened = article end
function menu:boardEnterEdit(index) opened = index end
local tile = draw(2, "pair", "favorites", two)
tile:onTapSelect()
assert(opened == "favorites")
for i, hit in ipairs(tile.hits) do
    hit.dimen = { index = i }
    tile:onTapSelect(nil, { pos = { intersectWith = function(_, area) return area.index == i end } })
    assert(opened == two.rows[i])
end
tile:onHoldSelect()
assert(opened == 1)
print("bookorbit_board_articles_test.lua: ok (" .. cases .. " screen configurations)")
