local _ = require("bookorbit_gettext")
local T = require("ffi/util").template
local Dialog = require("bookorbit_dialog_ui")
local Local = require("bookorbit_vocabulary_local")
local Reader = require("bookorbit_vocabulary_reader")
local Remote = require("bookorbit_vocabulary_remote")
local Options = require("bookorbit_vocabulary_options")

local Actions = {}
local function errorMessage(reason)
    if reason == "denied" then return _("Vocabulary access denied.") end
    if reason == "account" then return _("Edit this widget for this account.") end
    if reason == "server" then return _("Update BookOrbit to use this widget.") end
    if reason == "refresh" then return _("Refresh Home while online.") end
    if reason == "book" then return _("Open a book or pin a title.") end
    if reason == "statistics" then return _("Reading statistics needed.") end
    return Reader.message(reason)
end
Actions.message = errorMessage

local function warn(reason) require("bookorbit_toast").error(errorMessage(reason)) end

local function accessible(menu, result)
    return not result.remote or (result.account == Remote.account(menu) and not menu.vocabulary_denied)
end

local function browse(menu, result, group, page)
    if not accessible(menu, result) then return warn("denied") end
    local function show(data, reason)
        if not data or not data.rows[1] then return warn(reason) end
        local options = {}
        for _, row in ipairs(data.rows) do
            local sub = row.sourceTitle
            if row.definition and row.definition ~= "" then sub = row.definition end
            table.insert(options, { label = row.word, sub = sub })
        end
        if page > 0 then table.insert(options, { label = _("Previous page") }) end
        if (page + 1) * 6 < data.total then table.insert(options, { label = _("Next page") }) end
        Dialog.choose({
            title = group.label or _("Vocabulary"),
            data = true,
            sub = T(_("%1 of %2"), page + 1, math.ceil(data.total / 6)),
            options = options,
            on_pick = function(i)
                if not accessible(menu, result) then return warn("denied") end
                if data.rows[i] then return menu:boardLookup(data.rows[i].word) end
                local back = page > 0 and i == #data.rows + 1
                browse(menu, result, group, page + (back and -1 or 1))
            end,
        })
    end
    if page == 0 and group.rows then return show(group) end
    if group.query then return Remote.page(menu, group.query, page, result, show) end
    if group.filter then return show(Local.words(group.filter, page)) end
    warn()
end

function Actions.run(menu, action)
    local result = action.result
    if not result then return warn(action.reason) end
    if not accessible(menu, result) then return warn("denied") end
    if action.kind == "vocab-next" then
        menu.vocabulary_offsets = menu.vocabulary_offsets or {}
        menu.vocabulary_offsets[action.key] = action.index
        return menu:updateItems(nil, true)
    elseif action.kind == "vocab-source" then
        local row = action.row
        if row.bookId then return menu:loadBookDetail(row.bookId) end
        return menu:runSearch({}, row.sourceTitle, nil, true)
    elseif action.kind == "vocab-drill" then
        return browse(menu, result, action.group, 0)
    end
    local item = action.item
    if item.type == "vocab_milestones" and item.props.mode == "titles" then
        local data, reason = Local.get("vocab_books", { mode = "total" }, action.data)
        if not data then return warn(reason) end
        result = data
    end
    if not result.groups then return browse(menu, result, result, 0) end
    if not result.groups[1] then return warn() end
    local options = {}
    for _, group in ipairs(result.groups) do
        table.insert(options, { label = group.label .. "  ·  " .. Actions.count(result, group) })
    end
    Dialog.choose({
        title = Options.byType[item.type].title,
        data = true,
        options = options,
        on_pick = function(i) browse(menu, result, result.groups[i], 0) end,
    })
end

function Actions.count(result, group)
    if result.rate then return string.format("%.1f", group.count) end
    return tostring(group.count) .. (result.percent and "%" or "")
end

return Actions
