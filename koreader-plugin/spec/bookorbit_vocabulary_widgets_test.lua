package.path = "koreader-plugin/bookorbit.koplugin/?.lua;koreader-plugin/spec/helpers/?.lua;" .. package.path
local fs = require("temp_filesystem").new()
local sqlite = require("vocabulary_sqlite")
local now = os.time({ year = 2026, month = 3, day = 9, hour = 12 })
local file = fs.path .. "/vocabulary_builder.sqlite3"
local stats = fs.path .. "/statistics.sqlite3"
local online = true
local dialog, message
package.loaded["lua-ljsqlite3/init"] = {
    open = function(path, mode)
        assert(mode == "ro" and (path == file or path == stats))
        return sqlite.open(path, mode)
    end,
}
package.loaded["libs/libkoreader-lfs"] = {
    attributes = function(path, key)
        local a = fs:attributes(path, key)
        if type(a) == "table" then a.modification = 1 end
        return a
    end,
}
package.loaded.datastorage = { getSettingsDir = function() return fs.path end }
package.loaded.bookorbit_gettext = function(s) return s end
package.loaded["ffi/util"] = { template = function(s) return s end }
package.loaded["ui/network/manager"] = { isConnected = function() return online end }
package.loaded.bookorbit_dialog_ui = { choose = function(o) dialog = o end }
package.loaded.bookorbit_toast = { error = function(s) message = s end }
package.loaded.bookorbit_board_data = { localDaily = function() return { ["2026-03-08"] = 780, ["2026-03-09"] = 301 } end }
package.loaded.bookorbit_board_ui = { clearSnapshots = function() end }

local Local = require("bookorbit_vocabulary_local")
local Actions = require("bookorbit_vocabulary_actions")
local Remote = require("bookorbit_vocabulary_remote")
local Caps = require("bookorbit_capabilities")
local d = { now = now, continue_reading = { { title = "A" } } }
local function get(kind, mode, value) return Local.get("vocab_" .. kind, { mode = mode, value = value, order = "recent" }, d) end
assert(select(2, get("current", "current")) == "missing")
local db = sqlite.open(file)
db:exec(
    "CREATE TABLE vocabulary(word TEXT PRIMARY KEY,book_title TEXT,create_time INTEGER,prev_context TEXT,next_context TEXT,highlight TEXT)"
)
db:exec("INSERT INTO vocabulary VALUES('first','B'," .. (now - 86400) .. ",NULL,NULL,NULL)")
for i = 1, 9 do
    db:exec("INSERT INTO vocabulary VALUES('word" .. i .. "','A'," .. (now - i) .. ",'a ',' here','selection')")
end
db:exec("INSERT INTO vocabulary VALUES('last',NULL," .. (now - 20) .. ",NULL,NULL,NULL)")
local start, previous, stop = Local.period(now, "week")
assert(os.date("%Y-%m-%d", start) == "2026-03-09" and os.date("%Y-%m-%d", previous) == "2026-03-02")
assert(os.date("%Y-%m-%d", stop) == "2026-03-16")
local growth = assert(get("growth", "week"))
assert(growth.count == 10 and growth.previous == 1 and growth.total == 11)
assert(growth.calendar[2] == -1 and #growth.series == 7 and growth.series[1] == 10)
assert(Local.words(growth.buckets[1], 0).total == 10)
assert(#get("growth", "weeks").series == 12)
assert(#get("growth", "month").calendar == 31)
assert(#get("growth", "year").series == 12)
assert(get("current", "current").total == 9 and get("current", "pin", "B").total == 1)
assert(get("current", "pin", "' OR 1=1").total == 0)
local week = assert(get("week", "week"))
assert(week.minutes == 5 and week.previous == 1 and week.top == "A" and week.books == 1 and week.total == 10)
assert(get("week", "rolling").minutes == 18)
local context = assert(get("context", "device"))
assert(context.total == 9 and #context.rows == 6 and context.rows[1].selectedText == "selection")
assert(get("milestones", "titles").total == 2 and get("milestones", "context").total == 9)
assert(get("milestones", "words").total == 11)
assert(get("books", "recent").groups[1].label == "A" and get("books", "month").groups[2].count == 1)
assert(select(2, get("books", "hour")) == "statistics")
local reading = sqlite.open(stats)
reading:exec("CREATE TABLE book(id INTEGER PRIMARY KEY,title TEXT,last_open INTEGER)")
reading:exec("INSERT INTO book VALUES (1,'A',5),(2,'B',2),(3,'B',3)")
reading:exec("CREATE TABLE page_stat_data(id_book INTEGER,page INTEGER,duration INTEGER)")
reading:exec("INSERT INTO page_stat_data VALUES (1,1,500),(1,1,100),(1,2,600),(2,5,30)")
reading:close()
assert(Local.current({}) == "A")
local ranks = assert(get("books", "hour"))
assert(#ranks.groups == 1 and ranks.groups[1].count == 27)
assert(get("books", "pages").groups[1].count == 450)
local menu = { client = { server_url = "http://fixture", username = "one" }, vocabulary_rotation = 456 }
function menu:boardLookup(word) self.selected = word end
Actions.run(menu, { kind = "vocab-open", item = { type = "vocab_context" }, result = context })
assert(#dialog.options == 7)
dialog.on_pick(7)
assert(#dialog.options == 4 and dialog.options[1].label == "word7")
dialog.on_pick(4)
dialog.on_pick(1)
assert(menu.selected == "word1")
Actions.run(menu, { kind = "vocab-drill", result = ranks, group = ranks.groups[1] })
assert(dialog.title == "A" and #dialog.options == 7)
db:exec("BEGIN EXCLUSIVE")
assert(select(2, get("growth", "year")) == "busy")
db:exec("ROLLBACK")
db:close()
fs:cleanup()

local request, client, calls, status = {}, menu.client, {}, nil
local function add(kind, mode, order, layout, value)
    local item = { type = "vocab_" .. kind, props = { mode = mode, order = order, layout = layout, value = value } }
    if value then item.props.owner = Remote.account(menu) end
    Remote.collect(menu, request, item)
    return item
end
add("current", "pin", nil, "list", "private title")
add("context", "device")
add("milestones", "words")
assert(not next(request))
local inbox = add("inbox", "any")
local langs = add("languages", "coverage")
local favorite = add("favorites", "favorite", "daily", "meaning")
add("favorites", "favorite", "daily", "meaning")
local custom = add("favorites", "tag", "open", "notes", "my tag")
for i = 1, 8 do
    add("languages", "language", nil, "list", "lang" .. i)
end
function menu:listEnsureCapabilities() end
function menu:fetch(_, fn) return fn() end
function menu:runConnected(fn) fn() end
function menu:dashboardCache() return self.body end
function menu:cacheDashboard(body) self.body = body end
function client:withDevice(body)
    body.deviceId = "test"
    return body
end
function client:request(method, path, body)
    assert(method == "POST" and path == "/koreader/plugin/vocabulary/widgets")
    assert(body.schemaVersion == 1 and body.deviceId == "test" and body.monthStart)
    calls[#calls + 1] = body
    if status then return nil, status end
    local response = { schemaVersion = 1, lists = {} }
    if body.inbox then response.inbox = { any = 3, undefined = 2, unmatched = 2, unknown = 0, duplicates = 1 } end
    if body.languages then response.languages = { { language = "en", count = 4, defined = 1, added = 2 } } end
    for i, q in ipairs(body.lists or {}) do
        if q.kind == "favorite" then assert(q.seed == os.date("%Y-%m-%d") and not q.notes) end
        if q.kind == "tag" then assert(q.seed == "456" and q.value == "my tag" and q.notes) end
        response.lists[i] = { total = 8, rows = { { word = q.kind .. (q.page or 0) } } }
    end
    return response
end
Caps.remember(client, { capabilities = {} })
assert(not Remote.refresh(menu, request) and #calls == 0)
Caps.remember(client, { capabilities = { "vocabularyWidgetsV1" } })
local cache = Remote.refresh(menu, request)
assert(#calls == 2 and #calls[1].lists == 8 and #calls[2].lists == 2)
assert(calls[1].inbox and calls[1].languages and not calls[2].inbox)
assert(not Remote.missing(menu, request, cache))
d.vocabulary_cache, d.online = cache, true
assert(Remote.get(menu, inbox, d).total == 3 and Remote.get(menu, langs, d).groups[1].count == 25)
local saved = Remote.get(menu, favorite, d)
assert(saved.rows[1].word == "favorite0" and not saved.stale)
assert(Remote.get(menu, custom, d).rows[1].word == "tag0")
Actions.run(menu, { kind = "vocab-open", item = favorite, result = saved })
dialog.on_pick(2)
assert(dialog.options[1].label == "favorite1")
online = false
local n = #calls
Remote.page(menu, saved.query, 2, saved, function() error("offline") end)
assert(#calls == n and message:find("Connect"))
online = true
status = 503
d.vocabulary_cache = Remote.refresh(menu, request, cache)
assert(Remote.get(menu, favorite, d).stale)
client.username = "two"
assert(not Remote.get(menu, favorite, d) and Remote.missing(menu, request, cache))
local other = {}
Remote.collect(menu, other, custom)
assert(not next(other))
client.username = "one"
menu.body = { boardVocabulary = cache }
status = 403
assert(select(2, Remote.refresh(menu, request, cache, { is_current = function() return false end })) == "cancelled")
assert(menu.body.boardVocabulary)
assert(not Remote.refresh(menu, request, cache))
assert(not menu.body.boardVocabulary and not Remote.get(menu, favorite, d) and menu.vocabulary_denied)
print("bookorbit_vocabulary_widgets_test.lua: ok")
