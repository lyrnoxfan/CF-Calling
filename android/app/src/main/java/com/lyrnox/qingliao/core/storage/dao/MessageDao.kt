package com.lyrnox.qingliao.core.storage.dao

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Transaction
import com.lyrnox.qingliao.core.storage.entity.MessageEntity
import kotlinx.coroutines.flow.Flow

@Dao
interface MessageDao {
    @Query("SELECT * FROM messages WHERE roomId = :roomId ORDER BY createdAt ASC, id ASC")
    fun observeByRoom(roomId: String): Flow<List<MessageEntity>>

    /** 最新 limit 条，按 createdAt DESC, id DESC 返回；展示时由调用方反转为升序。 */
    @Query("SELECT * FROM messages WHERE roomId = :roomId ORDER BY createdAt DESC, id DESC LIMIT :limit")
    suspend fun getLatest(roomId: String, limit: Int): List<MessageEntity>

    @Query(
        """
        SELECT * FROM messages
        WHERE roomId = :roomId
          AND (createdAt < :beforeCreated OR (createdAt = :beforeCreated AND id < :beforeId))
        ORDER BY createdAt DESC, id DESC
        LIMIT :limit
        """,
    )
    suspend fun getOlder(roomId: String, beforeCreated: Long, beforeId: String, limit: Int): List<MessageEntity>

    @Query("SELECT * FROM messages WHERE roomId = :roomId AND id = :id LIMIT 1")
    suspend fun getById(roomId: String, id: String): MessageEntity?

    @Query(
        """
        SELECT * FROM messages
        WHERE roomId = :roomId AND clientId = :clientId AND clientId != ''
        ORDER BY createdAt DESC, id DESC
        LIMIT 1
        """,
    )
    suspend fun findByClientId(roomId: String, clientId: String): MessageEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(entity: MessageEntity)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(list: List<MessageEntity>)

    @Query("SELECT id FROM messages WHERE roomId = :roomId AND id IN (:ids) AND deleted = 1")
    suspend fun deletedInBatch(roomId: String, ids: List<String>): List<String>

    /** 只查当前批次的复合主键。返回最终写入的记录，供会话摘要和未读计数复用。 */
    @Transaction
    suspend fun upsertAllPreservingDeleted(items: List<MessageEntity>): List<MessageEntity> {
        if (items.isEmpty()) return emptyList()
        val deleted = mutableSetOf<Pair<String, String>>()
        for ((room, rows) in items.groupBy { it.roomId }) {
            // 为旧版 SQLite 的 999 个绑定参数限制留余量。
            for (ids in rows.map { it.id }.distinct().chunked(900)) {
                for (id in deletedInBatch(room, ids)) deleted.add(room to id)
            }
            for (row in rows) if (row.deleted) deleted.add(room to row.id)
        }
        val merged = items.distinctBy { it.roomId to it.id }.map { item ->
            if ((item.roomId to item.id) in deleted) {
                item.copy(deleted = true, text = "", filename = "", mime = "", size = 0L, duration = 0.0)
            } else item
        }
        upsertAll(merged)
        return merged
    }

    @Query("UPDATE messages SET deleted = 1, text = '', filename = '', mime = '', size = 0, duration = 0 WHERE roomId = :roomId AND id = :id")
    suspend fun markDeleted(roomId: String, id: String)

    @Query("DELETE FROM messages WHERE roomId = :roomId")
    suspend fun deleteByRoom(roomId: String): Int

    @Query("SELECT * FROM messages WHERE roomId = :roomId ORDER BY createdAt DESC, id DESC LIMIT :limit")
    fun getLatestBlocking(roomId: String, limit: Int): List<MessageEntity>

    @Query(
        """
        SELECT * FROM messages
        WHERE roomId = :roomId
          AND (createdAt < :beforeCreated OR (createdAt = :beforeCreated AND id < :beforeId))
        ORDER BY createdAt DESC, id DESC
        LIMIT :limit
        """,
    )
    fun getOlderBlocking(roomId: String, beforeCreated: Long, beforeId: String, limit: Int): List<MessageEntity>

    @Query("SELECT * FROM messages WHERE roomId = :roomId AND id = :id LIMIT 1")
    fun getByIdBlocking(roomId: String, id: String): MessageEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    fun upsertBlocking(entity: MessageEntity)

    @Query("UPDATE messages SET deleted = 1, text = '', filename = '', mime = '', size = 0, duration = 0 WHERE roomId = :roomId AND id = :id")
    fun markDeletedBlocking(roomId: String, id: String)

    @Query("DELETE FROM messages WHERE roomId = :roomId")
    fun deleteByRoomBlocking(roomId: String): Int

    @Query("DELETE FROM messages")
    suspend fun deleteAll()

    @Query("DELETE FROM messages")
    fun deleteAllBlocking(): Int
}
