local Reader = require("bookorbit_vocabulary_reader")
local query = Reader.query
local Local = {}
local function date(t) return os.date("%Y-%m-%d", t) end

-- Calendar boundaries must follow the reader's timezone across DST changes.
local function shift(t, days, months)
    local d = os.date("*t", t)
    return os.time({ year = d.year, month = d.month + (months or 0), day = d.day + days, hour = 0 })
end

function Local.period(now, period)
    local day = os.date("*t", now)
    local monday = -((day.wday + 5) % 7)
    if period == "month" then
        local start = shift(now, 1 - day.day)
        return start, shift(start, 0, -1), shift(start, 0, 1)
    elseif period == "year" then
        local start = shift(now, 1 - day.day, 1 - day.month)
        return start, shift(start, 0, -12), shift(start, 0, 12)
    elseif period == "weeks" then
        return shift(now, monday - 77), shift(now, monday - 161), shift(now, monday + 7)
    elseif period == "rolling" then
        return shift(now, -6), shift(now, -13), shift(now, 1)
    end
    return shift(now, monday), shift(now, monday - 7), shift(now, monday + 7)
end

local function statisticsPath()
    local path = require("datastorage"):getSettingsDir() .. "/statistics.sqlite3"
    if require("libs/libkoreader-lfs").attributes(path, "mode") == "file" then return path end
end

function Local.current(d)
    local lead = d.continue_reading and d.continue_reading[1]
    if lead and lead.title and lead.title ~= "" then return lead.title end
    local path = statisticsPath()
    if not path then return end
    local ok, db = pcall(require("lua-ljsqlite3/init").open, path, "ro")
    if not ok or not db then return end
    local found, title = pcall(db.rowexec, db, "SELECT title FROM book WHERE last_open>0 ORDER BY last_open DESC LIMIT 1")
    pcall(db.close, db)
    if found then return title end
end

local function column(v, field) return v[field] and "v." .. field or "NULL" end
local function hasContext(v)
    return "(" .. column(v, "prev_context") .. " <> '' OR " .. column(v, "next_context") .. " <> '')"
end
local function filter(v, title, f)
    local parts, params = { "1=1" }, {}
    local function add(expr, value)
        parts[#parts + 1], params[#params + 1] = expr, value
    end
    if f.title then add(title .. " = ?", f.title) end
    if f.from then add(column(v, "create_time") .. " >= ?", f.from) end
    if f.untilTime then add(column(v, "create_time") .. " < ?", f.untilTime) end
    if f.context then parts[#parts + 1] = hasContext(v) end
    return table.concat(parts, " AND "), params
end

local function words(db, v, title, join, f, page)
    local where, params = filter(v, title, f)
    local from = " FROM vocabulary v" .. join .. " WHERE " .. where
    local n = tonumber(query(db, "SELECT count(*)" .. from, unpack(params))[1][1])
    local result = { filter = f, total = n, rows = {} }
    if n == 0 then return result end
    local fields = { "v.word", title, column(v, "highlight"), column(v, "prev_context"), column(v, "next_context") }
    local order = v.create_time and "v.create_time DESC,v.word" or "v.word"
    local offset = (page or 0) * 6
    if f.rotate then offset = (offset + f.rotate) % n end
    local function read(start, size)
        local sql = "SELECT " .. table.concat(fields, ",") .. from .. " ORDER BY " .. order .. " LIMIT ? OFFSET ?"
        local args = { unpack(params) }
        args[#args + 1], args[#args + 2] = size, start
        for _, r in ipairs(query(db, sql, unpack(args))) do
            result.rows[#result.rows + 1] =
                { word = r[1], sourceTitle = r[2], selectedText = r[3], before = r[4], after = r[5] }
        end
    end
    local size = math.min(6, n - (page or 0) * 6)
    if size > 0 then read(offset, size) end
    if f.rotate and #result.rows < size then read(0, size - #result.rows) end
    return result
end

function Local.words(f, page) return Reader.inspect(words, f, page) end

local function growth(db, v, mode, now)
    if not v.create_time then return nil, "unsupported" end
    local start, previous, stop = Local.period(now, mode)
    local rows = query(
        db,
        [[SELECT date(create_time,'unixepoch','localtime'), count(*) FROM vocabulary
        WHERE create_time>=? AND create_time<? GROUP BY 1 LIMIT 734]],
        previous,
        math.min(stop, now + 1)
    )
    local result = {
        total = tonumber(db:rowexec("SELECT count(*) FROM vocabulary")),
        count = 0,
        previous = 0,
        filter = { from = start, untilTime = math.min(stop, now + 1) },
        series = {},
        calendar = {},
        buckets = {},
    }
    local daily = {}
    for _, row in ipairs(rows) do
        daily[row[1]] = tonumber(row[2])
        if row[1] < date(start) then result.previous = result.previous + tonumber(row[2]) end
    end
    local t, i = start, 0
    while t < stop do
        local count = daily[date(t)] or 0
        result.count = result.count + count
        result.calendar[#result.calendar + 1] = t <= now and count or -1
        local bucket = mode == "year" and tonumber(os.date("%m", t)) or mode == "weeks" and math.floor(i / 7) + 1 or i + 1
        result.series[bucket] = (result.series[bucket] or 0) + count
        result.buckets[bucket] = result.buckets[bucket] or { from = t }
        t, i = shift(t, 1), i + 1
        result.buckets[bucket].untilTime = t
    end
    result.leading = (os.date("*t", start).wday + 5) % 7
    return result
end

local function ranking(db, v, title, join, mode, now)
    local rate = mode == "hour" or mode == "pages"
    local where = title .. " IS NOT NULL AND trim(" .. title .. ")<>''"
    local args, since = {}
    if mode == "month" then
        if not v.create_time then return nil, "unsupported" end
        since = Local.period(now, "month")
        where = where .. " AND v.create_time>=?"
        args[1] = since
    end
    local statement = "WITH counts AS (SELECT "
        .. title
        .. " AS name,count(*) AS n,max("
        .. column(v, "create_time")
        .. ") AS latest FROM vocabulary v"
        .. join
        .. " WHERE "
        .. where
        .. " GROUP BY 1)"
    if rate then
        local path = statisticsPath()
        if not path then return nil, "statistics" end
        -- Both SQLite files stay read-only. Exclude duplicate titles with no reliable book match.
        db:exec("PRAGMA query_only=ON")
        query(db, "ATTACH DATABASE ? AS reading", path)
        statement = statement
            .. [[, unique_titles AS (SELECT title,min(id) AS id FROM reading.book GROUP BY title HAVING count(*)=1),
            stats AS (SELECT b.title,sum(min(p.duration,600)) AS seconds,count(DISTINCT p.page) AS pages
            FROM unique_titles b JOIN reading.page_stat_data p ON p.id_book=b.id GROUP BY b.title)
            SELECT name,n,]]
            .. (mode == "hour" and "n*3600.0/nullif(seconds,0)" or "n*100.0/nullif(pages,0)")
            .. " AS rate FROM counts JOIN stats ON stats.title=name WHERE rate>0 ORDER BY rate DESC,n DESC,name"
    else
        statement = statement
            .. " SELECT name,n FROM counts ORDER BY "
            .. (mode == "recent" and "latest DESC,n DESC,name" or "n DESC,name")
    end
    local groups = {}
    for _, r in ipairs(query(db, statement .. " LIMIT 8", unpack(args))) do
        groups[#groups + 1] = { label = r[1], count = tonumber(r[3] or r[2]), filter = { title = r[1], from = since } }
    end
    return { groups = groups, rate = rate }
end

local function fetch(db, v, title, join, kind, p, d, now)
    local mode = p.mode
    if kind == "vocab_growth" then return growth(db, v, mode, now) end
    if kind == "vocab_current" then
        local name = mode == "pin" and p.value or Local.current(d)
        if not name or name == "" then return nil, "book" end
        return words(db, v, title, join, { title = name })
    end
    if kind == "vocab_context" then
        return words(db, v, title, join, {
            context = true,
            rotate = p.order == "recent" and 0 or p.order == "open" and (d.rotation or now) or tonumber(
                os.date("%Y%j", now)
            ),
        })
    end
    if kind == "vocab_books" then return ranking(db, v, title, join, mode, now) end
    if kind == "vocab_milestones" then
        local expr = mode == "titles" and "count(distinct nullif(trim(" .. title .. "),''))" or "count(*)"
        local where = mode == "context" and " WHERE " .. hasContext(v) or ""
        local n = tonumber(db:rowexec("SELECT " .. expr .. " FROM vocabulary v" .. join .. where))
        return { total = n, filter = { context = mode == "context" } }
    end
    if kind == "vocab_week" then
        if not v.create_time then return nil, "unsupported" end
        local start, previous = Local.period(now, mode)
        local result = words(db, v, title, join, { from = start, untilTime = now + 1 })
        result.previous = tonumber(
            query(db, "SELECT count(*) FROM vocabulary WHERE create_time>=? AND create_time<?", previous, start)[1][1]
        )
        result.books = tonumber(
            query(
                db,
                "SELECT count(distinct nullif(trim("
                    .. title
                    .. "),'')) FROM vocabulary v"
                    .. join
                    .. " WHERE v.create_time>=? AND v.create_time<=?",
                start,
                now
            )[1][1]
        )
        local top = query(
            db,
            "SELECT "
                .. title
                .. " FROM vocabulary v"
                .. join
                .. " WHERE v.create_time>=? AND v.create_time<=? AND trim("
                .. title
                .. ")<>'' GROUP BY 1 ORDER BY count(*) DESC,1 LIMIT 1",
            start,
            now
        )
        result.top = top[1] and top[1][1]
        local daily = require("bookorbit_board_data").localDaily(now)
        local seconds = 0
        for key, value in pairs(daily) do
            if key >= date(start) and key <= date(now) then seconds = seconds + value end
        end
        result.minutes = math.floor(seconds / 60)
        return result
    end
end

function Local.get(kind, p, d) return Reader.inspect(fetch, kind, p, d, d.now or os.time()) end
return Local
