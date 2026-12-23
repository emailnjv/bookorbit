-- Keep edits separate from evictable catalog pages. Retain a bounded set of
-- confirmations so an older cached page cannot undo a successful sync.
local Outbox = {}
Outbox.__index = Outbox
local fields = { "favorite", "archived" }
local MAX_ITEMS = 256
local active

local function copy(t)
    local result = {}
    for k, v in pairs(t or {}) do result[k] = v end
    return result
end

function Outbox.new(items, persist)
    return setmetatable({ items = items, persist = persist }, Outbox)
end

function Outbox.forAccount(client)
    local key = tostring(client.server_url) .. "|" .. tostring(client.username)
    if active and active.key == key then return active end
    local file = require("datastorage"):getSettingsDir() .. "/bookorbit-articles-" .. require("ffi/sha2").md5(key) .. ".json"
    local json = require("rapidjson")
    local items = {}
    local input = io.open(file, "r")
    if input then
        local ok, saved = pcall(json.decode, input:read("*a"))
        input:close()
        if not ok or type(saved) ~= "table" or saved.key ~= key or type(saved.items) ~= "table" then
            return Outbox.new({}, function() return false end)
        end
        items = saved.items
    end
    active = Outbox.new(items, function(updated)
        local data = json.encode({ key = key, items = updated })
        if not require("util").writeToFile(data, file .. ".tmp", true, false, true) then return false end
        return os.rename(file .. ".tmp", file)
    end)
    active.key = key
    return active
end

function Outbox:save(id, entry)
    local items = copy(self.items)
    items[id] = entry
    local n, oldest = 0, nil
    for k, v in pairs(items) do
        n = n + 1
        if not v.favorite and not v.archived and k ~= id and (not oldest or v.changed < items[oldest].changed) then oldest = k end
    end
    if n > MAX_ITEMS then
        if not oldest then return false end
        items[oldest] = nil
    end
    local ok, saved = pcall(self.persist, items)
    if not ok or not saved then return false end
    self.items = items
    return true
end

function Outbox:overlay(article)
    local item = self.items[tostring(article.bookId)]
    local a = copy(article)
    a.pending = false
    if item then
        for _, field in ipairs(fields) do
            local key = field .. "Version"
            if item.article[key] > a[key] then
                a[field], a[key] = item.article[field], item.article[key]
            end
            if item[field] then
                a[field], a.pending = item[field].value, true
            end
        end
    end
    return a
end

function Outbox:enqueue(article, field, value, when)
    local id = tostring(article.bookId)
    local item = copy(self.items[id])
    item.article = copy(article)
    item.article.pending = nil
    item.changed = os.time()
    local previous = item[field]
    item[field] = {
        value = value, editedAt = when,
        baseVersion = previous and previous.baseVersion or article[field .. "Version"],
    }
    return self:save(id, item)
end

function Outbox:count()
    local n, blocked = 0, 0
    for _, item in pairs(self.items) do
        for _, field in ipairs(fields) do
            if item[field] then
                n = n + 1
                if item[field].blocked then blocked = blocked + 1 end
            end
        end
    end
    return n, blocked
end

function Outbox:nextEdit(manual, skipped)
    local delay
    for id, item in pairs(self.items) do
        for _, field in ipairs(fields) do
            local edit = item[field]
            if edit and not skipped[edit] and (manual or not edit.blocked) then
                local wait = (edit.retry or 0) - os.time()
                if manual or wait <= 0 then return id, field, edit end
                delay = math.min(delay or wait, wait)
            end
        end
    end
    return nil, nil, nil, delay
end

function Outbox:finish(id, field, sent, result, err)
    local item = copy(self.items[id])
    local edit = item[field]
    if not edit then return true end
    if result and result.field == field and type(result.version) == "number" and type(result.value) == "boolean" then
        item.article = copy(item.article)
        item.changed = os.time()
        item[field .. "ConfirmedAt"] = item.changed
        item.article[field], item.article[field .. "Version"] = result.value, result.version
        if edit == sent then
            item[field] = nil
        elseif result.outcome ~= "keptServer" then
            -- An undo was saved while this request was in flight.
            item[field] = copy(edit)
            item[field].baseVersion = result.version
        end
    elseif edit == sent then
        edit = copy(edit)
        edit.attempts = (edit.attempts or 0) + 1
        edit.retry = os.time() + math.min(3600, 30 * 2 ^ math.min(7, edit.attempts - 1))
        edit.blocked = err == 400 or err == 401 or err == 403 or err == 404 or edit.attempts >= 5
        item[field] = edit
    else
        return true
    end
    return self:save(id, item)
end

local function matches(a, filter)
    return filter == "all" or (filter == "favorites" and a.favorite)
        or (filter == "archived" and a.archived) or (filter == "unread" and not a.archived)
end

function Outbox:rows(page, filter, before)
    local rows, seen = {}, {}
    local function add(article)
        local a = self:overlay(article)
        seen[a.bookId] = true
        if matches(a, filter) then table.insert(rows, a) end
    end
    for _, a in ipairs(page.articles or {}) do add(a) end
    for _, item in pairs(self.items) do
        local id = item.article.bookId
        local field = filter == "favorites" and "favorite" or "archived"
        local confirmed = item[field .. "ConfirmedAt"]
        if not seen[id] and filter ~= "all" and (item[field] or (confirmed and page.saved and confirmed >= page.saved))
                and (not before or id < before) and (not page.nextBefore or id >= page.nextBefore) then
            add(item.article)
        end
    end
    table.sort(rows, function(a,b) return a.bookId > b.bookId end)
    return rows
end

return Outbox
