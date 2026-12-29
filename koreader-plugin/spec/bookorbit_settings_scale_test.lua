package.path = "koreader-plugin/bookorbit.koplugin/?.lua;" .. package.path
package.loaded["bookorbit_api"] = {}
package.loaded["device"] = { screen = {
    getWidth = function() return 600 end,
    getHeight = function() return 800 end,
    getDPI = function() return 167 end,
    isColorEnabled = function() return false end,
} }
package.loaded["bookorbit_gettext"] = function(value) return value end
package.loaded["ui/uimanager"] = { show = function() end }
package.loaded["bookorbit_menu_page"] = { new = function(_, page) return page end }
package.loaded["ui/geometry"] = { new = function(_, rect) return rect end }
for _, name in ipairs({ "ui/widget/iconwidget", "ui/widget/verticalspan", "ui/font", "ffi/blitbuffer", "ffi/util",
        "bookorbit_download_root", "bookorbit_shortcut" }) do
    package.loaded[name] = {}
end

local Metrics = require("bookorbit_board_metrics")
local function widget()
    return { getSize = function() return { h = 20 } end }
end
local choices, rows
package.loaded["bookorbit_board_ui"] = { text = widget, space = widget, vstack = widget }
package.loaded["bookorbit_menu_ui"] = {
    wide = function() return false end, mx = function() return 0 end, rowsIn = function(w) return w end,
    row = widget, group = widget, section = widget, pageHeader = widget,
    segmented = function(_, labels, selected, action_for)
        if action_for(1).kind == "ui-scale" then
            rows = rows + 1
            for i, label in ipairs(labels) do
                table.insert(choices, { label = label, selected = selected == i, action = action_for(i) })
            end
        end
        return widget()
    end,
}

local plugin = { settings = {}, gesturesData = function() return {} end }
local saved
G_reader_settings = { flush = function() saved = plugin.settings.ui_scale end }
local page = require("bookorbit_settings_page").open(plugin, nil, "home")
function page:refresh()
    assert(saved == Metrics.get().scale, "the new size is applied and saved before redraw")
end
for _, width in ipairs({ 320, 600 }) do
    for i, scale in ipairs(Metrics.UI_SCALES) do
        choices, rows = {}, 0
        page:build(Metrics.px(width), Metrics.px(800))
        assert(rows == (width == 320 and 2 or 1), "only narrow pickers need two rows")
        assert(#choices == #Metrics.UI_SCALES, "every size is offered once")
        for j, choice in ipairs(choices) do
            local value = Metrics.UI_SCALES[j]
            assert(tonumber(choice.label:match("^([%d.]+)x$")) == value and choice.action.value == value)
            assert(choice.selected == (value == Metrics.get().scale), "only the current size is highlighted")
        end
        page:on_action(choices[i].action)
        assert(saved == scale, "tapping the label saves the corresponding size")
    end
end
print("bookorbit_settings_scale_test.lua: ok")
