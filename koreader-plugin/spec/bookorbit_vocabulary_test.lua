package.path = "koreader-plugin/bookorbit.koplugin/?.lua;koreader-plugin/spec/helpers/?.lua;" .. package.path
local fs = require("temp_filesystem").new()
local sqlite = require("vocabulary_sqlite")
local file = fs.path .. "/vocabulary_builder.sqlite3"
local objects, hashes, serial = {}, {}, 0
local function copy(v)
    if type(v) ~= "table" then return v end
    local o = {}
    for k, item in pairs(v) do o[k] = copy(item) end
    return o
end
package.loaded["rapidjson"] = {
    encode = function(v)
        local text = fs:serialize(v)
        objects[text] = copy(v)
        return text
    end,
    decode = function(text) return copy(assert(objects[text])) end,
}
package.loaded["ffi/sha2"] = { md5 = function(v)
    if not hashes[v] then serial = serial + 1; hashes[v] = tostring(serial) end
    return hashes[v]
end }
package.loaded["lua-ljsqlite3/init"] = {open = function(path, mode)
    if path == file then assert(mode == "ro") end
    return sqlite.open(path, mode)
end}
package.loaded["libs/libkoreader-lfs"] = {attributes = function(path)
    local a = fs:attributes(path)
    if a then a.modification = 1 end
    return a
end}
package.loaded.datastorage = {getSettingsDir = function() return fs.path end}
local dialog, pending, supported = nil, {}, true
package.loaded.bookorbit_dialog_ui = {
    actions = function(o) dialog = o end,
    confirm = function(o) dialog = o end,
}
package.loaded.bookorbit_gettext = function(s) return s end
package.loaded["ui/network/manager"] = {isConnected = function() return true end}
package.loaded["ui/uimanager"] = {scheduleIn = function(_, _, fn) table.insert(pending, fn) end}
package.loaded.bookorbit_toast = {show = function() end, error = function() end}
package.loaded.bookorbit_capabilities = {supports = function() return supported end}
local reader = require("bookorbit_vocabulary_reader")
local sync = require("bookorbit_vocabulary_sync")
local index = require("bookorbit_vocabulary_index")
assert(reader.recent().reason == "missing")
local db = sqlite.open(file)
db:exec("CREATE TABLE vocabulary(word TEXT PRIMARY KEY, book_title TEXT, create_time INTEGER)")
db:exec("INSERT INTO vocabulary VALUES('café','Legacy',900)")
assert(reader.recent().rows[1].sourceTitle == "Legacy")
db:exec("DROP TABLE vocabulary")
db:exec("CREATE TABLE vocabulary(word TEXT PRIMARY KEY, title_id INTEGER, create_time INTEGER, prev_context TEXT, next_context TEXT, review_count INTEGER)")
db:exec("CREATE TABLE title(id INTEGER PRIMARY KEY, name TEXT)")
assert(reader.recent().total == 0)
db:exec("INSERT INTO title VALUES(1,'Book')")
db:exec("INSERT INTO vocabulary VALUES('run',1,200,'She ',' home',4),('Café',8,100,NULL,NULL,0),('café',1,90,NULL,NULL,0),('b',1,30,NULL,NULL,0),('a',1,20,NULL,NULL,0)")
assert(reader.recent().rows[1].before == "She ")
assert(reader.recent().rows[2].sourceTitle == nil)
db:exec("ALTER TABLE vocabulary ADD COLUMN highlight TEXT")
db:exec("UPDATE vocabulary SET highlight='ran' WHERE word='run'")
assert(reader.recent().rows[1].selectedText == "ran")
assert(reader.page("", 2, {}).rows[2].word == "a")
db:exec("BEGIN EXCLUSIVE")
assert(reader.recent().reason == "busy")
db:exec("ROLLBACK")
local client = {username = "u", device_id = "fixture", server_url = "bookorbit"}
local plugin = {settings={auto_sync=true}, isLoggedIn=function() return true end,
    newClient=function() return client end, submitSyncJob=function(_, job) job.run() end}
local batches, generation, interrupt = {}, 0, true
function client:withDevice(body) body.deviceId = self.device_id; return body end
function client:request(_, path, body)
    if path:match("/runs$") then generation = generation+1 end
    if path:match("/batches$") then
        table.insert(batches, body)
        if interrupt then interrupt = false; return nil, "timeout" end
    end
    return {generation=generation, maxRows=2, maxBytes=262144, sequence=body.sequence or 0, complete=path:match("/complete$")~=nil, inserted=0, updated=0}
end
local function run()
    sync.menu(plugin)
    dialog.rows[1].run()
    if dialog.on_ok then dialog.on_ok() end
    for _=1,100 do
        if not pending[1] then return end
        table.remove(pending, 1)()
    end
    error("sync did not finish")
end
supported=false
run()
assert(generation==0)
supported=true
run()
assert(index.load(client).scan.pending and #batches==1)
index.transaction(client, function(s) s.retry=nil end)
run()
assert(#batches==4 and batches[1].rows[1].word == batches[2].rows[1].word)
assert(index.load(client).total==5)
for _, b in ipairs(batches) do
    for _, r in ipairs(b.rows) do assert(not r.before and not r.counter and not r.selectedText) end
end
run()
assert(#batches==4, "unchanged scan sent words")
db:exec("UPDATE title SET name='New title' WHERE id=1")
run()
assert(#batches==7, "title changes update all connected words")
db:exec("DELETE FROM vocabulary WHERE word='a'")
run()
assert(#batches==7)
run()
assert(#batches==8 and batches[8].missing[1]=="a")
db:exec("INSERT INTO vocabulary VALUES('a',1,20,NULL,NULL,0,NULL)")
run()
assert(#batches==9 and batches[9].rows[1].word=="a")
sync.menu(plugin)
dialog.rows[2].run()
dialog.rows[3].run()
run()
assert(batches[#batches].rows[1].counter==4 and batches[#batches].rows[1].selectedText=="ran")
db:exec("UPDATE vocabulary SET review_count=0 WHERE word='run'")
run()
assert(batches[#batches].rows[1].counter==0)
db:exec("DELETE FROM vocabulary")
run()
assert(index.load(client).reason=="drop")
client.username="other"
assert(not index.load(client).allowed)
db:close()
fs:cleanup()
print("bookorbit_vocabulary_test.lua: ok")
