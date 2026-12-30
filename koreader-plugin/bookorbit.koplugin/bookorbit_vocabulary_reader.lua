local Reader = {}

local function path()
    return require("datastorage"):getSettingsDir() .. "/vocabulary_builder.sqlite3"
end

function Reader.signature()
    local attrs = require("libs/libkoreader-lfs").attributes
    local main, wal = attrs(path()), attrs(path() .. "-wal") or {}
    if not main or main.mode ~= "file" then return nil end
    return table.concat({ main.size, main.modification, wal.size or 0, wal.modification or 0 }, ":")
end

-- Close the statement even when a lock or corrupt page interrupts iteration.
function Reader.query(db, sql, ...)
    local stmt = db:prepare(sql)
    local ok, rows = pcall(function(...)
        if select("#", ...) > 0 then stmt:bind(...) end
        local result = {}
        while true do
            local row = stmt:step()
            if not row then return result end
            result[#result+1] = row
        end
    end, ...)
    stmt:close()
    if not ok then error(rows) end
    return rows
end

local function columns(db, name)
    local cols = {}
    for _, row in ipairs(Reader.query(db, "PRAGMA table_info(" .. name .. ")")) do cols[row[2]] = true end
    return cols
end

local function inspect(db, action, ...)
    if db.set_busy_timeout then db:set_busy_timeout(150) else db:exec("PRAGMA busy_timeout=150") end
    local v = columns(db, "vocabulary")
    if not v.word then return nil, "unsupported" end
    local title, join = v.book_title and "v.book_title" or "NULL", ""
    if v.title_id then
        local t = columns(db, "title")
        if t.id and t.name then
            title, join = "t.name", " LEFT JOIN title t ON t.id=v.title_id"
        end
    end
    return action(db, v, title, join, ...)
end

local function count(db)
    return assert(tonumber(db:rowexec("SELECT count(*) FROM vocabulary")))
end

local function read(db, v, title, join, cursor, limit, options)
    local function col(name, enabled)
        return v[name] and enabled and ("v." .. name) or "NULL"
    end
    local fields = { "v.word", options.titles == false and "NULL" or title, col("create_time", options.dates ~= false), col("highlight", options.context),
        col("prev_context", options.context), col("next_context", options.context), col("review_count", options.counters) }
    local sql = "SELECT " .. table.concat(fields, ",") .. " FROM vocabulary v" .. join
    local rows, total
    if cursor == nil then
        total = count(db)
        rows = Reader.query(db, sql .. " ORDER BY " .. (v.create_time and "v.create_time DESC," or "") .. "v.word LIMIT ?", limit)
    else
        rows = Reader.query(db, sql .. " WHERE v.word > ? ORDER BY v.word LIMIT ?", cursor, limit)
    end
    local items = {}
    for _, r in ipairs(rows) do
        items[#items+1] = { word = r[1], sourceTitle = r[2], reportedAt = tonumber(r[3]),
            selectedText = r[4], before = r[5], after = r[6], counter = tonumber(r[7]) }
    end
    return { rows = items, total = total }
end

function Reader.inspect(action, ...)
    if not Reader.signature() then return nil, "missing" end
    local ok, db = pcall(function() return require("lua-ljsqlite3/init").open(path(), "ro") end)
    local result, reason
    if ok and db then
        ok, result, reason = pcall(inspect, db, action, ...)
        pcall(db.close, db)
        if ok then return result, reason end
    end
    local msg = tostring(result or db):lower()
    if msg:find("busy") or msg:find("locked") then return nil, "busy" end
    return nil, "unavailable"
end

function Reader.page(cursor, limit, options)
    return Reader.inspect(read, cursor, math.min(100, limit), options)
end

function Reader.count()
    return Reader.inspect(count)
end

function Reader.recent()
    local page, reason = Reader.page(nil, 8, { context = true })
    return page or { rows = {}, reason = reason }
end

function Reader.message(reason)
    local _ = require("bookorbit_gettext")
    if reason == "busy" then return _("Vocabulary is busy. Try again.") end
    if reason == "missing" then return _("Open Vocabulary Builder first.") end
    if reason then return _("Vocabulary unavailable") end
    return _("No saved words")
end

return Reader
