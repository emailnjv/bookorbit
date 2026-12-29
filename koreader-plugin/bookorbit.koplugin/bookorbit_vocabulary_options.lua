local _ = require("bookorbit_gettext")
local Options = {}
local labels = {
    week = _("This week"),
    month = _("This month"),
    weeks = _("Last 12 weeks"),
    year = _("This year"),
    rolling = _("Last 7 days"),
    current = _("Follow current book"),
    pin = _("Pin a book"),
    total = _("Total words"),
    latest = _("Latest word"),
    recent = _("Most recent"),
    hour = _("Words per reading hour"),
    pages = _("Words per 100 pages"),
    any = _("All issues"),
    undefined = _("Missing definitions"),
    unmatched = _("Unmatched books"),
    unknown = _("Unknown languages"),
    duplicates = _("Possible duplicates"),
    defined = _("Saved definitions"),
    favorite = _("Starred words"),
    tag = _("Tag"),
    book = _("Book title"),
    author = _("Author"),
    language = _("Language code"),
    daily = _("Rotate daily"),
    open = _("Shuffle on opening Home"),
    words = _("Words"),
    titles = _("Different books"),
    context = _("Words with context"),
    device = _("On this reader"),
    account = _("BookOrbit"),
    all = _("All languages"),
    added = _("New this month"),
    coverage = _("Definition coverage"),
    count = _("Count"),
    change = _("Change"),
    summary = _("Summary"),
    chart = _("Bar chart"),
    calendar = _("Calendar"),
    compact = _("Compact"),
    detail = _("Detailed"),
    quote = _("Passage"),
    list = _("Word list"),
    bars = _("Ranked bars"),
    meaning = _("Definition"),
    notes = _("Definition and notes"),
    progress = _("Progress bar"),
    remaining = _("Remaining"),
    target = _("Next milestone"),
    custom = _("Custom target"),
    original = _("Original passage"),
    source = _("Passage and source"),
}
Options.labels = labels
local all = { "S", "M", "L", "XL" }
local wide = { "M", "L", "XL" }
local entries = {
    {
        "vocab_growth",
        _("Vocabulary growth"),
        _("Words added over time"),
        all,
        { "week", "month", "weeks", "year" },
        { "count", "change" },
        { "summary", "chart" },
        { "chart", "calendar" },
    },
    {
        "vocab_current",
        _("Current book words"),
        _("Follow your reading or pin a title"),
        all,
        { "current", "pin" },
        { "count", "latest" },
        { "latest", "quote" },
        { "list", "quote" },
    },
    {
        "vocab_books",
        _("Vocabulary by book"),
        _("Rank titles by words or reading rate"),
        wide,
        { "total", "recent", "month", "hour", "pages" },
        nil,
        { "compact", "bars" },
        { "bars", "compact" },
    },
    {
        "vocab_inbox",
        _("Vocabulary inbox"),
        _("Definitions and sources to check"),
        all,
        { "any", "undefined", "unmatched", "unknown", "duplicates" },
        { "count" },
        { "summary", "compact" },
        { "detail", "compact" },
    },
    {
        "vocab_favorites",
        _("Favorite words"),
        _("Stars, tags, languages and books"),
        all,
        { "favorite", "tag", "language", "book", "author" },
        { "latest", "count" },
        { "meaning", "latest" },
        { "meaning", "notes", "list" },
    },
    {
        "vocab_milestones",
        _("Vocabulary milestones"),
        _("Track a collection target"),
        { "S", "M", "L" },
        { "words", "titles", "context", "defined", "language" },
        { "progress", "remaining" },
        { "progress", "remaining" },
        { "progress", "remaining" },
    },
    {
        "vocab_languages",
        _("Vocabulary by language"),
        _("Language totals and definitions"),
        wide,
        { "all", "coverage", "added", "language" },
        nil,
        { "compact", "bars" },
        { "bars", "compact" },
    },
    {
        "vocab_context",
        _("In context"),
        _("Rediscover a word in its passage"),
        wide,
        { "device", "account" },
        nil,
        { "original", "source" },
        { "source", "original" },
    },
    {
        "vocab_week",
        _("This week in words"),
        _("Reading time, titles and new words"),
        all,
        { "week", "rolling", "month" },
        { "count", "change" },
        { "summary", "list" },
        { "detail", "list" },
    },
}
Options.byType = {}
for _, e in ipairs(entries) do
    local spec =
        { type = e[1], title = e[2], desc = e[3], sizes = e[4], modes = e[5], S = e[6], M = e[7], L = e[8], XL = e[8] }
    Options.byType[spec.type] = spec
end

function Options.register(library)
    for _, entry in ipairs(entries) do
        local spec = Options.byType[entry[1]]
        table.insert(library, {
            type = spec.type,
            tab = "vocabulary",
            new = true,
            sizes = spec.sizes,
            props = { mode = spec.modes[1] },
            name = function() return spec.title end,
            desc = function() return spec.desc end,
        })
    end
end
function Options.size(item) return item.rh == 1 and (item.cw == 1 and "S" or "M") or (item.cw == 2 and "L" or "XL") end
function Options.layouts(item)
    local code = Options.size(item)
    local mode = item.props.mode
    if item.type == "vocab_languages" and mode == "language" then return { "summary", "list" } end
    if item.type == "vocab_inbox" and mode ~= "any" and code ~= "S" then return { "count", "list" } end
    if item.type == "vocab_context" and mode == "account" then return { "meaning", "source", "original" } end
    if item.type == "vocab_growth" and code == "XL" then return { "calendar", "chart" } end
    if item.type == "vocab_favorites" and code == "XL" then return { "list", "meaning", "notes" } end
    return Options.byType[item.type][code]
end

local function choose(title, keys, current, onPick)
    if #keys == 1 then return onPick(keys[1]) end
    local choices = {}
    for i, key in ipairs(keys) do
        choices[i] = { label = labels[key], selected = current == key }
    end
    require("bookorbit_dialog_ui").choose({ title = title, options = choices, on_pick = function(i) onPick(keys[i]) end })
end

function Options.layout(item, apply)
    local choices = Options.layouts(item)
    choose(_("Layout"), choices, item.props.layout or choices[1], function(key)
        item.props.layout = key
        apply(item)
    end)
end

local function input(title, value, number, apply)
    require("bookorbit_text_entry").open({
        title = title,
        value = tostring(value or ""),
        hint = number and "1000" or title,
        validate = function(v)
            if
                not v:match("%S")
                or #v > 250
                or (number and (not v:match("^%d+$") or tonumber(v) < 1 or tonumber(v) > 9999999))
            then
                return _("Enter a valid value.")
            end
        end,
        on_submit = function(v) apply(v:match("^%s*(.-)%s*$")) end,
    })
end

function Options.configure(item, apply)
    local p, kind = item.props, item.type
    local spec = Options.byType[kind]
    local function layout() Options.layout(item, apply) end
    local function behavior()
        if kind == "vocab_milestones" then
            return choose(_("Goal"), { "target", "custom" }, p.goal and "custom" or "target", function(goal)
                if goal == "target" then
                    p.goal = nil
                    return layout()
                end
                input(_("Custom target"), p.goal, true, function(v)
                    p.goal = tonumber(v)
                    layout()
                end)
            end)
        end
        if kind == "vocab_favorites" or kind == "vocab_context" then
            return choose(_("Word order"), { "daily", "open", "recent" }, p.order or "daily", function(order)
                p.order = order
                layout()
            end)
        end
        layout()
    end
    choose(spec.title, spec.modes, p.mode, function(mode)
        if mode ~= p.mode then
            p.value = nil
            -- A pinned language and a ranked list have different layout choices.
            if kind == "vocab_languages" or kind == "vocab_inbox" or kind == "vocab_context" then
                p.layout = nil
                for _, code in ipairs(all) do
                    p["layout_" .. code] = nil
                end
            end
        end
        p.mode = mode
        if mode == "pin" or mode == "tag" or mode == "book" or mode == "author" or mode == "language" then
            return input(mode == "pin" and labels.book or labels[mode], p.value, false, function(value)
                p.value = value
                behavior()
            end)
        end
        behavior()
    end)
end
return Options
