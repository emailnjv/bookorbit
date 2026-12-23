package.path = "koreader-plugin/bookorbit.koplugin/?.lua;" .. package.path

local Outbox = require("bookorbit_article_outbox")
local persisted = {}
local function save(items)
    persisted = items
    return true
end
local function article(id)
    return { bookId = id, title = "Test", favorite = false, archived = false, favoriteVersion = 1, archivedVersion = 2 }
end
local a = article(1)
local page = { saved = os.time(), articles = { a } }
local queue = Outbox.new(persisted, save)
local stamp = "2026-12-23T09:00:00Z"
assert(queue:enqueue(a, "favorite", true, stamp))
assert(queue:enqueue(queue:overlay(a), "archived", true))
queue = Outbox.new(persisted, save)
assert(queue:count() == 2)
assert(#queue:rows(page, "unread") == 0)
assert(queue:rows(page, "all")[1].pending)
assert(queue:rows({ articles = {} }, "favorites")[1].archived)
assert(queue:rows({ articles = {} }, "archived")[1].favorite)
assert(#queue:rows({articles = {}, nextBefore = 2}, "favorites") == 0)
assert(a.favorite == false and a.archived == false)
local id, field, sent = queue:nextEdit(false, {})
assert(id == "1" and field == "favorite" and sent.editedAt == stamp)
assert(queue:enqueue(queue:overlay(a), "favorite", false, stamp))
assert(queue:finish(id, field, sent, { field = field, version = 2, value = true, outcome = "applied" }))
local _, _, undo = queue:nextEdit(false, {})
assert(undo.value == false and undo.baseVersion == 2, "an older response must preserve the newer undo")
assert(queue:finish(id, field, undo, nil, 500))
local _, archive, pending = queue:nextEdit(false, {})
assert(archive == "archived" and pending.baseVersion == 2, "retries do not block other fields")
assert(queue:finish(id, archive, pending, { field = archive, version = 4, value = false, outcome = "keptServer" }))
assert(not queue:overlay(a).archived and queue:overlay(a).archivedVersion == 4)
local next_id, _, _, delay = queue:nextEdit(false, {})
assert(not next_id and delay > 0)
local _, _, retry = queue:nextEdit(true, {})
assert(retry.editedAt == stamp)
assert(queue:finish(id, field, retry, nil, 403))
assert(not queue:nextEdit(false, {}))
local count, blocked = queue:count()
assert(count == 1 and blocked == 1)
local _, _, manual = queue:nextEdit(true, {})
assert(queue:finish(id, field, manual, {field = field, version = 3, value = false, outcome = "unchanged"}))
assert(queue:count() == 0 and not queue:overlay(a).pending)
local fresh = article(1)
fresh.favorite = true
fresh.favoriteVersion = 4
assert(queue:overlay(fresh).favorite, "a stale confirmation must never override refreshed data")
local unrelated = Outbox.new({}, save)
assert(unrelated:enqueue(fresh, "archived", true))
assert(#unrelated:rows({ saved = page.saved, articles = {} }, "favorites") == 0, "archiving cannot restore stale favorites")
local failed = Outbox.new({}, function() return false end)
assert(not failed:enqueue(a, "favorite", true) and failed:count() == 0)
local full = Outbox.new({}, save)
for i = 1, 256 do assert(full:enqueue(article(i), "favorite", true)) end
assert(not full:enqueue(article(257), "favorite", true) and full:count() == 256)

local connected, attempts, jobs = false, 0, {}
local client = { server_url = "local", username = "one" }
function client:catalogEditArticle(_, key, change)
    attempts = attempts + 1
    return { field = key, version = 2, value = change.value, outcome = "applied" }
end
local plugin = { settings = { auto_sync = false }, isLoggedIn = function() return true end,
    newClient = function() return client end, submitSyncJob = function(_, job) job.run() end }
package.loaded["ui/network/manager"] = { isConnected = function() return connected end }
package.loaded["bookorbit_toast"] = {error = error}
package.loaded["ui/uimanager"] = {scheduleIn = function(_, _, fn) table.insert(jobs, fn) end}
package.loaded["bookorbit_capabilities"] = { supports = function() return true end }
package.loaded["bookorbit_gettext"] = function(s) return s end
local other = Outbox.new({}, save)
Outbox.forAccount = function(c) return c.username == "one" and queue or other end
local Sync = require("bookorbit_article_sync")
for i = 1, 16 do assert(queue:enqueue(article(i), "favorite", true)) end
Sync.request(plugin, "edit", {})
assert(attempts == 0)
connected = true
Sync.request(plugin, "manual", {})
assert(attempts == 12)
table.remove(jobs,1)()
assert(attempts == 16 and queue:count() == 0, "manual even with auto sync disabled")
assert(queue:enqueue(a,"archived",true))
client.username = "two"
Sync.request(plugin, "manual", {})
assert(attempts == 16 and queue:count() == 1, "another account cannot send these edits")
client.username = "one"
local send = client.catalogEditArticle
function client:catalogEditArticle(...)
    client.username = "two"
    return send(self, ...)
end
Sync.request(plugin, "manual", {})
assert(queue:count() == 1 and other:count() == 0, "ignore stale replies after switching accounts")
client.username = "one"
client.catalogEditArticle = send
plugin.settings.auto_sync = true
Sync.request(plugin, "network_connected", {})
assert(queue:count() == 0 and attempts == 18, "retry on reconnection")
print("bookorbit_article_outbox_test.lua: ok")
