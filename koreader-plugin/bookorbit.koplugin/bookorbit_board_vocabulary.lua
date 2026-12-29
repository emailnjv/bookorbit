local _ = require("bookorbit_gettext")
local T = require("ffi/util").template
local BoardData = require("bookorbit_board_data")
local Dates = require("bookorbit_dates")
local M = require("bookorbit_board_metrics")
local UI = require("bookorbit_board_ui")
local Local = require("bookorbit_vocabulary_local")
local Remote = require("bookorbit_vocabulary_remote")
local Options = require("bookorbit_vocabulary_options")
local Actions = require("bookorbit_vocabulary_actions")
local px, lh, ink = M.px, M.lh1, M.INK
local labels = Options.labels
local Board = { run = Actions.run }

-- Picker previews use examples even if a reader has never opened a dictionary.
local function example(kind)
    local result = {
        total = 24,
        count = 8,
        previous = 6,
        books = 3,
        minutes = 142,
        top = _("Book title"),
        inbox = { any = 24, undefined = 14, unmatched = 11, unknown = 8, duplicates = 2 },
        rows = {
            { word = "orbit", before = "In ", after = " around the sun.", sourceTitle = _("Book title") },
            { word = "perigee" },
            { word = "apogee" },
        },
        series = { 1, 2, 0, 3, 2, 0, 0 },
        calendar = { 1, 2, 0, 3, 2, -1, -1 },
        buckets = {},
        leading = 0,
    }
    if kind == "vocab_books" or kind == "vocab_languages" then
        local books = kind == "vocab_books"
        result.groups = {
            { label = books and "Dubliners" or "en", count = 16 },
            { label = books and "Candide" or "fr", count = 8 },
        }
    end
    return result
end

local function data(ctx, item)
    local kind, p = item.type, item.props
    if ctx.preview then return example(kind) end
    if Remote.source(kind, p) then return Remote.get(ctx.menu, item, ctx.d) end
    -- Reuse a local result through redraws during editing, never past a database change.
    local menu, d = ctx.menu, ctx.d
    local signature = require("bookorbit_vocabulary_reader").signature()
    local stamp = table.concat({
        signature or "",
        os.date("%Y%m%d", d.now),
        d.rotation or 0,
        d.continue_reading[1] and d.continue_reading[1].title or "",
    }, "|")
    local cache = menu.vocabulary_local
    local now = d.now or os.time()
    if not cache or cache.stamp ~= stamp or now < cache.at or now - cache.at >= 30 then
        cache = { stamp = stamp, at = now, entries = {} }
        menu.vocabulary_local = cache
    end
    local key = table.concat({ kind, p.mode, p.order or "", p.value or "" }, "|")
    if cache.entries[key] then return cache.entries[key] end
    local result, reason = Local.get(kind, p, d)
    cache.entries[key] = result
    return result, reason
end

local function line(w, value, size, bold, muted)
    return UI.text(tostring(value), { w = w, s = size, b = bold, col = muted and ink.g4 or ink.black, data = true })
end

local function body(w, h, value, size, serif)
    size = size or 13
    local n = math.max(1, math.floor(h / M.lh(size)))
    while n > 1 and M.textBoxHeight(n, size) > h do
        n = n - 1
    end
    return UI.text(value, { w = w, s = size, lines = n, serif = serif, data = true })
end

local function metric(w, h, value, sub, bar)
    local room = h - (sub and lh(11) or 0) - (bar and px(5) + px(4) or 0)
    local size = 36
    while size > 12 and lh(size) > room do
        size = size - 1
    end
    size = UI.fitSize(tostring(value), { s = size, b = true }, w, 12)
    return UI.vstack({ w = w, h = h }, {
        UI.flex(),
        line(w, value, size, true),
        UI.flex(),
        bar and UI.bar(w, px(5), bar) or false,
        bar and UI.space(nil, px(4)) or false,
        sub and line(w, sub, 11, false, true) or false,
    })
end

local function drill(widget, result, group) return UI.hit(widget, { kind = "vocab-drill", result = result, group = group }) end

local function ranking(w, h, r, bars)
    if #r.groups == 0 then return body(w, h, r.rate and _("No matching reading statistics.") or Actions.message()) end
    local rows, peak = {}, r.percent and 100 or 1
    for _, g in ipairs(r.groups) do
        peak = math.max(peak, g.count)
    end
    local count = math.min(#r.groups, math.max(1, math.floor(h / (lh(12) + px(bars and 9 or 4)))))
    local rh = math.min(px(bars and 44 or 34), math.floor(h / count))
    for i = 1, count do
        local g = r.groups[i]
        local n = UI.text(Actions.count(r, g), { s = 12, b = true })
        local title = line(w - n:getSize().w - px(6), g.label, 12)
        rows[i] = drill(
            UI.vstack({ w = w, h = rh }, {
                UI.flex(),
                UI.hstack({ w = w, gap = px(6) }, { title, n }),
                bars and UI.space(nil, px(2)) or false,
                bars and UI.bar(w, px(3), 100 * g.count / peak) or false,
                UI.flex(),
            }),
            r,
            g
        )
    end
    return UI.vstack({ w = w, h = h }, rows)
end

local function calendar(w, h, r)
    local days, cells = r.calendar, {}
    if #days == 7 then
        local pitch = math.floor(w / 7)
        local row = {}
        for i, n in ipairs(days) do
            local f = r.buckets[i]
            local label = f and BoardData.shortWeekday(f.from) or tostring(i)
            local count = n < 0 and "" or tostring(n)
            local shade = n <= 0 and ink.ge or n == 1 and ink.ga or n < 5 and ink.g5 or ink.black
            local tile = UI.vstack({ w = pitch, h = h, align = "center" }, {
                UI.flex(),
                UI.text(label, { s = 11, w = pitch, align = "center", data = true }),
                UI.space(nil, px(4)),
                UI.rect(pitch - px(4), px(12), shade),
                UI.space(nil, px(4)),
                UI.text(count, { s = 14, b = true }),
                UI.flex(),
            })
            row[i] = f and n >= 0 and drill(tile, r, { filter = f, label = Dates.shortDayMonth(f.from) }) or tile
        end
        return UI.hstack({ w = w, h = h }, row)
    end
    local cols = math.ceil((r.leading + #days) / 7)
    local pitch = math.max(1, math.floor(math.min(w / cols, h / 7)))
    local size = math.max(1, pitch - math.max(1, math.floor(pitch / 6)))
    local left = math.floor((w - pitch * cols) / 2)
    for i, n in ipairs(days) do
        if n >= 0 then
            local j = i + r.leading - 1
            cells[#cells + 1] = {
                x = left + math.floor(j / 7) * pitch,
                y = (j % 7) * pitch,
                col = n == 0 and ink.ge or n == 1 and ink.ga or n < 5 and ink.g5 or ink.black,
            }
        end
    end
    return UI.cellGrid(w, h, size, 0, cells)
end

local function chart(w, h, r)
    local bars, peak = {}, math.max(1, unpack(r.series))
    local pitch = math.floor(w / #r.series)
    local bw = math.max(1, math.floor(pitch * 0.72))
    for i, n in ipairs(r.series) do
        local bh = math.max(1, math.floor(h * n / peak))
        local bar = UI.vstack({ w = pitch, h = h, align = "center" }, {
            UI.flex(),
            UI.rect(bw, bh, n == 0 and ink.gb or ink.black),
        })
        local f = r.buckets[i]
        bars[i] = f and drill(bar, r, { filter = f, label = Dates.shortDayMonth(f.from) }) or bar
    end
    return UI.hstack({ w = w, h = h }, bars)
end

local function delta(n, previous) return T(_("%1 vs previous"), string.format("%+d", n - previous)) end

local function growth(w, h, r, layout)
    if layout == "count" then return metric(w, h, r.count, labels.words) end
    if layout == "change" then return metric(w, h, r.count, delta(r.count, r.previous)) end
    local summary = T(_("%1 words · %2 total"), r.count, r.total)
    if layout == "summary" then return metric(w, h, summary, delta(r.count, r.previous)) end
    local height = h - lh(12) - px(4)
    return UI.vstack({ w = w, h = h }, {
        line(w, summary .. "   " .. delta(r.count, r.previous), 12, true),
        UI.space(nil, px(4)),
        layout == "calendar" and calendar(w, height, r) or chart(w, height, r),
    })
end

local function milestone(w, h, r, p, layout)
    local goal = p.goal
    if not goal then
        local step = 10
        while r.total >= 10 * step do
            step = step * 10
        end
        goal = r.total < step and step or r.total < 2.5 * step and 2.5 * step or r.total < 5 * step and 5 * step or 10 * step
    end
    local progress = r.total .. " / " .. goal
    local remaining = goal <= r.total and _("Goal reached") or T(_("%1 to go"), goal - r.total)
    if layout == "remaining" then return metric(w, h, remaining, progress) end
    return metric(w, h, progress, remaining, r.total * 100 / goal)
end

local function wordList(w, h, r)
    local rows = {}
    if not r.rows or not r.rows[1] then return body(w, h, Actions.message()) end
    local count = math.min(#r.rows, math.max(1, math.floor(h / (lh(13) + px(5)))))
    local rh = math.min(px(48), math.floor(h / count))
    for i = 1, count do
        local row = r.rows[i]
        local sub = row.definition and row.definition ~= "" and row.definition or row.sourceTitle
        rows[i] = UI.hit(
            UI.vstack({ w = w, h = rh }, {
                UI.flex(),
                line(w, row.word, 13, true),
                sub and rh >= lh(13) + lh(11) + px(2) and line(w, sub, 11, false, true) or false,
                UI.flex(),
            }),
            { kind = "lookup", word = row.word }
        )
    end
    return UI.vstack({ w = w, h = h }, rows)
end

local function week(w, h, r, layout)
    if layout == "count" then return metric(w, h, r.total, labels.words) end
    if layout == "change" then return metric(w, h, r.total, delta(r.total, r.previous)) end
    if layout == "list" then return wordList(w, h, r) end
    local stats = T(_("%1 words · %2 books · %3 min"), r.total, r.books, r.minutes)
    if layout == "summary" then return metric(w, h, stats, delta(r.total, r.previous)) end
    local top = r.top and line(w, T(_("Top book · %1"), r.top), 12) or false
    return UI.vstack({ w = w, h = h }, {
        line(w, stats, 15, true),
        line(w, delta(r.total, r.previous), 12, false, true),
        top,
        UI.space(nil, px(6)),
        wordList(w, h - lh(15) - lh(12) * (top and 2 or 1) - px(6), r),
    })
end

local function passage(row, w, h)
    local before = row.before or ""
    local selected = row.selectedText
    if not selected or selected == "" then selected = row.word end
    -- Keep the selection visible even when a device sends a long preceding paragraph.
    local limit = math.floor(w / M.fs(13) * math.max(1, math.floor(h / M.lh(13))) * 0.45)
    if #before > limit then before = "…" .. before:sub(-limit):gsub("^[\128-\191]+", "") end
    return before .. "«" .. selected .. "»" .. (row.after or "")
end

local function featured(w, h, r, layout, row, kind)
    if not row then return body(w, h, Actions.message()) end
    local source = row.sourceTitle and row.sourceTitle ~= "" and layout == "source" and h >= px(84)
    local meaning = row.definition and row.definition ~= "" and row.definition
    local inline = kind == "vocab_context" and layout == "meaning" and meaning and h < px(68)
    local title = inline and line(w, row.word .. " · " .. meaning, 13, true) or line(w, row.word, 16, true)
    local word = UI.hit(title, { kind = "lookup", word = row.word })
    local left = h - title:getSize().h - px(2)
    local footer
    if source and left >= lh(12) + lh(13) then
        footer = UI.hit(line(w, row.sourceTitle, 12, false, true), { kind = "vocab-source", result = r, row = row })
        left = left - lh(12)
    end
    local description
    if layout == "latest" then
        description = kind == "vocab_current" and (r.total .. " · " .. labels.words) or row.sourceTitle or meaning
    elseif (layout == "meaning" and kind ~= "vocab_context") or layout == "notes" then
        description = meaning or labels.undefined
        if layout == "notes" and row.notes and row.notes ~= "" then description = description .. "\n" .. row.notes end
    else
        if layout == "meaning" and meaning and not inline and left >= lh(12) + lh(13) then
            footer = line(w, meaning, 12, false, true)
            left = left - lh(12)
        end
        description = passage(row, w, left)
    end
    return UI.vstack({ w = w, h = h }, {
        word,
        UI.space(nil, px(2)),
        description and body(w, left, description, 13, true) or false,
        UI.flex(),
        footer or false,
    })
end

local function titleFor(item, r)
    local p, kind = item.props, item.type
    local title = Options.byType[kind].title
    if not r then return title end
    if kind == "vocab_current" then return r.filter and r.filter.title or labels.book end
    if kind == "vocab_growth" then return (item.cw == 1 and "" or title .. " · ") .. labels[p.mode] end
    if kind == "vocab_week" then return (item.cw == 1 and "" or labels.words .. " · ") .. labels[p.mode] end
    if kind == "vocab_inbox" and p.mode == "any" then return item.cw == 1 and title or title .. " · " .. r.total end
    if kind == "vocab_context" then return title end
    if kind == "vocab_languages" and p.mode == "all" then return title end
    if kind == "vocab_books" then return title .. " · " .. labels[p.mode] end
    return p.value or labels[p.mode] or title
end

local function content(w, h, item, r, layout, row)
    local kind, p = item.type, item.props
    if kind == "vocab_growth" then return growth(w, h, r, layout) end
    if kind == "vocab_week" then return week(w, h, r, layout) end
    if kind == "vocab_milestones" then return milestone(w, h, r, p, layout) end
    if layout == "count" then return metric(w, h, r.total, labels.words) end
    if layout == "list" then return wordList(w, h, r) end
    if r.groups then
        if layout == "summary" then
            local items = {}
            local col = math.floor(w / 2)
            local rh = math.floor(h / 2)
            for i, g in ipairs(r.groups) do
                items[i] = drill(
                    UI.hstack({ w = col, h = rh, gap = px(4) }, {
                        line(px(32), g.count, 12, true),
                        line(col - px(32) - px(4), g.label, 11),
                    }),
                    r,
                    g
                )
            end
            return UI.vstack({ w = w, h = h }, {
                UI.hstack({}, { items[1], items[2] }),
                UI.hstack({}, { items[3], items[4] }),
            })
        end
        return ranking(w, h, r, layout == "bars" or layout == "detail")
    end
    if kind == "vocab_languages" then
        return metric(w, h, T(_("%1 words · %2 defined"), r.total, r.defined), T(_("%1 new this month"), r.added))
    end
    return featured(w, h, r, layout, row, kind)
end

function Board.render(ctx, w, hh, p, item)
    local r, reason = data(ctx, item)
    local layout = p.layout or Options.layouts(item)[1]
    if item.action and item.action.kind == "vocab-open" then
        item.action.result, item.action.reason = r, reason
    end
    if r and item.type == "vocab_inbox" and p.mode == "any" then
        r.groups = {}
        for _, kind in ipairs({ "undefined", "unmatched", "unknown", "duplicates" }) do
            table.insert(r.groups, { label = labels[kind], count = r.inbox[kind], query = { kind = kind } })
        end
    end
    if r then r.percent = p.mode == "coverage" end
    local pad = px(item.rh == 1 and 7 or 11)
    local iw = w - 2 * pad
    local row = r and r.rows and r.rows[1]
    local title = titleFor(item, r)
    local button
    if
        row
        and r.rows[2]
        and item.cw > 1
        and layout ~= "list"
        and layout ~= "count"
        and (item.type == "vocab_context" or item.type == "vocab_favorites")
    then
        local key = ctx.menu:boardPage() .. "/" .. tostring(item.index)
        local offset = (ctx.menu.vocabulary_offsets or {})[key] or (p.order == "open" and r.stale and ctx.d.rotation) or 0
        local index = offset % #r.rows + 1
        row = r.rows[index]
        button = UI.hit(line(px(48), _("Next"), 11, true), { kind = "vocab-next", result = r, key = key, index = index })
    end
    local tw = iw - (button and px(48) + px(4) or 0)
    local link = row
        and row.sourceTitle
        and row.sourceTitle ~= ""
        and layout == "source"
        and hh - 2 * pad - lh(11) - px(3) < px(84)
    if link then title = row.sourceTitle end
    if r and r.stale then title = _("Cached") .. " · " .. title end
    local label = line(tw, title, 11, true, true)
    if link then label = UI.hit(label, { kind = "vocab-source", result = r, row = row }) end
    local heading = UI.hstack({ w = iw, gap = px(4) }, { label, button or false })
    local h = hh - 2 * pad - heading:getSize().h - px(3)
    return UI.vstack({ w = w, h = hh, pad = pad }, {
        heading,
        UI.space(nil, px(3)),
        r and content(iw, h, item, r, layout, row) or body(iw, h, Actions.message(reason), 12),
    })
end

return Board
