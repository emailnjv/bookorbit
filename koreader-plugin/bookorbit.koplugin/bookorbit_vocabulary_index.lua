local Reader = require("bookorbit_vocabulary_reader")
local json = require("rapidjson")
local hash = require("ffi/sha2").md5
local query = Reader.query
local Index = {}

function Index.key(client)
    return table.concat({client.server_url, client.username, client.device_id}, "\0")
end

local function file(client)
    return require("datastorage"):getSettingsDir() .. "/bookorbit-vocabulary-" .. hash(Index.key(client)) .. ".sqlite3"
end

-- All writes, including the checkpoint and one unacknowledged page, live here.
function Index.transaction(client, action)
    local db = require("lua-ljsqlite3/init").open(file(client))
    local ok, result = pcall(function()
        if db.set_busy_timeout then db:set_busy_timeout(200) else db:exec("PRAGMA busy_timeout=200") end
        db:exec("BEGIN IMMEDIATE")
        db:exec("CREATE TABLE IF NOT EXISTS state(id INTEGER PRIMARY KEY, content TEXT)")
        db:exec("CREATE TABLE IF NOT EXISTS words(word TEXT PRIMARY KEY, fingerprint TEXT, seen TEXT, absent INTEGER)")
        local data = db:rowexec("SELECT content FROM state WHERE id=1")
        local state = data and json.decode(data) or { key = Index.key(client) }
        assert(state.key == Index.key(client))
        if state.scan and os.time() - state.scan.started > 86400 then state.scan = nil end
        local value = action(state, db)
        query(db, "INSERT OR REPLACE INTO state VALUES(1,?)", json.encode(state))
        db:exec("COMMIT")
        return value
    end)
    if not ok then pcall(db.exec, db, "ROLLBACK") end
    db:close()
    if not ok then error(result) end
    return result
end

function Index.load(client)
    local f = io.open(file(client), "rb")
    if not f then return {} end
    f:close()
    return Index.transaction(client, function(s) return s end)
end

local function digest(row)
    -- Explicit field order keeps the digest stable across Lua hash seeds.
    return hash(json.encode({row.word, row.sourceTitle or false, row.reportedAt or false,
        row.selectedText or false, row.before or false, row.after or false, row.counter or false}))
end

function Index.prepare(db, scan, rows)
    local changed, size, stamps = {}, 1024, {}
    local stmt = db:prepare("SELECT fingerprint, absent FROM words WHERE word=?")
    local ok, err = pcall(function()
        for _, row in ipairs(rows) do
            local previous = stmt:reset():bind(row.word):step()
            local fingerprint = digest(row)
            if scan.rebuild or not previous or previous[1] ~= fingerprint or tonumber(previous[2]) > 0 then
                size = size + #json.encode(row) + 1
                if size > scan.bytes and #stamps > 0 then break end
                changed[#changed+1] = row
            end
            stamps[#stamps+1] = {row.word, fingerprint}
        end
    end)
    stmt:close()
    if not ok then error(err) end
    scan.pending = { stamps = stamps, rows = #changed > 0 and changed or nil }
end

function Index.missing(db, scan)
    local keys = {}
    for _, row in ipairs(query(db, "SELECT word FROM words WHERE seen<>? AND absent=1 AND word>? ORDER BY word LIMIT ?",
            scan.id, scan.missingCursor, math.min(60, scan.limit))) do
        keys[#keys+1] = row[1]
    end
    if #keys > 0 then scan.pending = { missing = keys } end
end

function Index.ack(db, scan, result)
    local p = scan.pending
    if p.missing then
        scan.missingCursor = p.missing[#p.missing]
    else
        local stmt = db:prepare("INSERT OR REPLACE INTO words VALUES(?,?,?,0)")
        local ok, err = pcall(function()
            for _, pair in ipairs(p.stamps) do
                stmt:reset():bind(pair[1], pair[2], scan.id):step()
                scan.cursor = pair[1]
            end
        end)
        stmt:close()
        if not ok then error(err) end
        scan.scanned = scan.scanned + #p.stamps
    end
    if result then
        scan.sequence, scan.inserted, scan.updated = result.sequence, result.inserted, result.updated
    end
    scan.pending = nil
end

function Index.finish(db, state, result)
    local scan = state.scan
    query(db, "UPDATE words SET absent=absent+1 WHERE seen<>? AND absent<2", scan.id)
    state.last = os.time()
    state.total, state.inserted, state.updated = scan.scanned, result.inserted, result.updated
    state.skipped = scan.scanned - result.inserted - result.updated
    state.scan, state.reason, state.retry, state.failures = nil, nil, nil, nil
end

return Index
