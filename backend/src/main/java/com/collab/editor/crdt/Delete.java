package com.collab.editor.crdt;

/**
 * "Hide the character with id {@code targetId}."
 *
 * <p>The character is not removed from the list; it becomes a tombstone. That way other replicas can
 * still insert after it, and delivering the same delete twice changes nothing.
 */
public record Delete(CharId targetId) implements Op {}
