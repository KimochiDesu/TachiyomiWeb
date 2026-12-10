package android.database.sqlite;

import android.database.Cursor;

/**
 * Placeholder so android.content.Context compiles. Tachiyomi Web's runner has no
 * Android SQLite; extensions don't use databases.
 */
public final class SQLiteDatabase {
    private SQLiteDatabase() {
        throw new UnsupportedOperationException("SQLite is not available in Tachiyomi Web's extension runner");
    }

    public interface CursorFactory {
        Cursor newCursor(SQLiteDatabase db, Object masterQuery, String editTable, Object query);
    }
}
