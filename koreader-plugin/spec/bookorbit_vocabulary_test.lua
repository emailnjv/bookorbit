package.path = "koreader-plugin/bookorbit.koplugin/?.lua;koreader-plugin/spec/helpers/?.lua;" .. package.path
local fs = require("temp_filesystem").new()
local sqlite = require("vocabulary_sqlite")
local file = fs.path .. "/vocabulary_builder.sqlite3"
local hashes, serial = {}, 0
package.loaded["rapidjson"] = require("tiny_json")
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
    confirm = function(o) dialog = o; return o end,
}
package.loaded.bookorbit_gettext = function(s) return s end
package.loaded["ui/network/manager"] = {isConnected = function() return true end}
package.loaded["ui/uimanager"] = {scheduleIn = function(_, _, fn) table.insert(pending, fn) end}
local warning
package.loaded.bookorbit_toast = {show = function() end, error = function(text) warning = text end}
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
local batches, generation, interrupt, denied, lastRun = {}, 0, true
function client:withDevice(body) body.deviceId = self.device_id; return body end
local policy = { policyVersion=0, titles=true, dates=true, context=true, counters=true }
function client:request(_, path, body)
    if path:match("/policy$") then return policy end
    if path:match("/runs$") then
        lastRun = body
        if denied then return nil, 403 end
        generation = generation+1
    end
    if path:match("/batches$") then
        table.insert(batches, body)
        if interrupt then interrupt = false; return nil, "timeout" end
    end
    return {generation=generation, maxRows=2, maxBytes=262144, sequence=body.sequence or 0, complete=path:match("/complete$")~=nil, inserted=0, updated=0}
end
local function drain()
    for _=1,100 do
        if not pending[1] then return end
        table.remove(pending, 1)()
    end
    error("sync did not finish")
end
local function run()
    sync.menu(plugin)
    dialog.rows[1].run()
    if dialog.on_ok then dialog.on_ok() end
    drain()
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
interrupt = true
db:exec("UPDATE vocabulary SET review_count=2 WHERE word='run'")
run()
assert(index.load(client).scan.pending)
policy = {policyVersion=1, titles=false, dates=false, context=false, counters=false}
index.transaction(client, function(s) s.retry=nil end)
local prior = #batches
run()
assert(#batches>prior and lastRun.policyVersion==1)
for i=prior+1,#batches do
    for _,r in ipairs(batches[i].rows) do
        assert(not r.sourceTitle and not r.reportedAt and not r.before and not r.selectedText and not r.counter)
    end
end
policy = {policyVersion=2, titles=true, dates=true, context=true, counters=true}
local old = #batches
run()
assert(index.load(client).reason=="confirm_sharing" and #batches==old)
run()
assert(index.load(client).allowed and lastRun.policyVersion==2)
db:exec("DELETE FROM vocabulary")
run()
assert(index.load(client).reason=="drop")
dialog = nil
sync.afterSweep(plugin, client)
assert(not dialog and index.load(client).reason=="drop", "a library sync cannot approve a drop")
client.username="other"
assert(not index.load(client).allowed)
sync.afterSweep(plugin, client)
assert(not dialog and not index.load(client).allowed, "empty vocabulary needs no prompt")
db:exec("INSERT INTO vocabulary VALUES('first',1,20,'private','text',4,'selected')")
plugin.settings.auto_sync = false
local before = #batches
sync.afterSweep(plugin, client)
assert(dialog.title == "Include vocabulary every time you use Sync now?" and dialog.text:find("On this reader · 1"))
assert(dialog.text:find("other · bookorbit") and #batches == before)
dialog.on_cancel()
dialog = nil
sync.afterSweep(plugin, client)
assert(not dialog and not index.load(client).allowed and #batches == before, "declining persists")
sync.menu(plugin)
assert(dialog.rows[6].label == "Include in Sync now" and dialog.rows[6].sub == "Off")
dialog.rows[6].run()
dialog.on_ok()
drain()
local s = index.load(client)
assert(s.withLibrary and s.allowed and s.last and not s.auto and lastRun.consent)
assert(#batches==before+1 and not lastRun.context and not lastRun.counters)
assert(batches[#batches].rows[1].word=="first" and not batches[#batches].rows[1].before)
db:exec("INSERT INTO vocabulary VALUES('second',1,21,NULL,NULL,0,NULL)")
dialog = nil
sync.afterSweep(plugin, client)
drain()
assert(not dialog and not lastRun.consent and #batches==before+2, "manual sync ignores automatic cooldown")
assert(#batches[#batches].rows==1 and batches[#batches].rows[1].word=="second")
local lastGeneration = generation
plugin.settings.auto_sync = true
index.transaction(client, function(state) state.last = os.time() - 3600 end)
sync.auto(plugin)
assert(generation == lastGeneration, "including vocabulary in Sync now does not opt into auto-sync")
index.transaction(client, function(state) state.rateLimited, state.retry = true, os.time() + 60 end)
sync.afterSweep(plugin, client)
assert(generation == lastGeneration and warning == "Please wait before retrying.")
index.transaction(client, function(state) state.retry = nil end)
sync.afterSweep(plugin, client)
drain()
assert(#batches==before+2, "an unchanged sweep sends no word payload")
client.server_url="another-server"
sync.afterSweep(plugin, client)
assert(dialog.on_ok and not index.load(client).allowed, "another server needs its own consent")
dialog.on_cancel()
client.server_url="bookorbit"
client.device_id="second-reader"
dialog = nil
sync.afterSweep(plugin, client)
assert(dialog.on_ok and not index.load(client).allowed, "every reader needs consent")
client.username="switched"
dialog.on_ok()
drain()
assert(not index.load(client).allowed and #batches==before+2, "stale consent cannot cross accounts")
client.username="other"
sync.afterSweep(plugin, client)
dialog.on_ok()
drain()
assert(index.load(client).total==2 and #batches==before+3, "the second reader imports its own list")
sync.menu(plugin)
dialog.rows[6].run()
local previous = generation
sync.afterSweep(plugin, client)
assert(generation == previous and not index.load(client).withLibrary, "opting out stops library imports")
client.device_id="fixture"
db:exec("DELETE FROM vocabulary WHERE word='first'")
sync.afterSweep(plugin, client)
drain()
local dropGeneration = generation
assert(index.load(client).reason == "drop")
sync.afterSweep(plugin, client)
drain()
assert(generation == dropGeneration and index.load(client).reason == "drop", "Sync now cannot confirm a smaller list")
run()
assert(not index.load(client).reason and index.load(client).total == 1, "explicit confirmation completes the import")
denied = true
sync.afterSweep(plugin, client)
drain()
s = index.load(client)
assert(not s.allowed and not s.withLibrary and not s.auto and warning:find("Vocabulary permission"))
db:close()
fs:cleanup()
print("bookorbit_vocabulary_test.lua: ok")
