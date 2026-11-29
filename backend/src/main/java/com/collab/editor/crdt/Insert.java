package com.collab.editor.crdt;

/**
 * "Put character {@code ch}, with identity {@code id}, right after the character {@code afterId}."
 *
 * <p>{@code afterId} may be {@link CharId#HEAD} (insert at the beginning). It refers to a character
 * by id, not by index, so the op means the same thing on every replica even if their texts differ
 * at the moment it arrives.
 */
public record Insert(CharId id, CharId afterId, char ch) implements Op {}
