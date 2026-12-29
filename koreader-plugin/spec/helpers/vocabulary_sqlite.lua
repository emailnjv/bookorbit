-- Exercise the actual SQL against the host SQLite when KOReader's binding isn't installed.
local ffi = require("ffi")
ffi.cdef[[
typedef struct sqlite3 sqlite3;
typedef struct sqlite3_stmt sqlite3_stmt;
int sqlite3_open_v2(const char*,sqlite3**,int,const char*);
int sqlite3_close(sqlite3*);
const char *sqlite3_errmsg(sqlite3*);
int sqlite3_prepare_v2(sqlite3*,const char*,int,sqlite3_stmt**,const char**);
int sqlite3_busy_timeout(sqlite3*,int);
int sqlite3_bind_text(sqlite3_stmt*,int,const char*,int,void*);
int sqlite3_step(sqlite3_stmt*);
int sqlite3_reset(sqlite3_stmt*);
int sqlite3_column_count(sqlite3_stmt*);
const char *sqlite3_column_text(sqlite3_stmt*,int);
int sqlite3_column_bytes(sqlite3_stmt*,int);
int sqlite3_finalize(sqlite3_stmt*);
]]
local lib = ffi.load("sqlite3")
local function open(path, mode)
    local db = ffi.new("sqlite3*[1]")
    assert(lib.sqlite3_open_v2(path, db, mode == "ro" and 1 or 6, nil) == 0)
    local ptr, conn = db[0], {}
    local function check(code)
        if code ~= 0 then error(ffi.string(lib.sqlite3_errmsg(ptr))) end
    end
    function conn:prepare(sql)
        local out = ffi.new("sqlite3_stmt*[1]")
        check(lib.sqlite3_prepare_v2(ptr, sql, -1, out, nil))
        local st, stmt = out[0], {}
        function stmt:bind(...)
            for i = 1, select("#", ...) do
                local val = tostring(select(i, ...))
                check(lib.sqlite3_bind_text(st, i, val, #val, ffi.cast("void*", -1)))
            end
            return self
        end
        function stmt:reset() check(lib.sqlite3_reset(st)); return self end
        function stmt:step()
            local rc = lib.sqlite3_step(st)
            if rc == 101 then return nil end
            if rc ~= 100 then check(rc) end
            local row = {}
            for i=0,lib.sqlite3_column_count(st)-1 do
                local v = lib.sqlite3_column_text(st, i)
                if v ~= nil then row[i+1] = ffi.string(v, lib.sqlite3_column_bytes(st, i)) end
            end
            return row
        end
        function stmt:close() lib.sqlite3_finalize(st) end
        return stmt
    end
    function conn:rowexec(sql)
        local stmt = self:prepare(sql)
        local row = stmt:step()
        stmt:close()
        if row then return row[1] end
    end
    conn.exec = conn.rowexec
    function conn:set_busy_timeout(ms) check(lib.sqlite3_busy_timeout(ptr,ms)) end
    function conn:close() check(lib.sqlite3_close(ptr)) end
    return conn
end
return {open = open}
