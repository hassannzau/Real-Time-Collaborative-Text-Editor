package com.collab.editor.crdt;

import com.fasterxml.jackson.annotation.JsonIgnore;
import java.util.Comparator;

/**
 * Unique identity of one character: (counter, siteId).
 *
 * <ul>
 *   <li>{@code counter} is the Lamport clock value of the replica when it created the character.
 *   <li>{@code siteId} is the name of the replica (user/browser tab) that created it.
 * </ul>
 *
 * Two different replicas never create the same id: either the siteId differs, or (same site) the
 * counter differs because a replica always increases its clock before creating an id.
 *
 * <p>Ordering: compare {@code counter} first; if equal, compare {@code siteId} as a string. This
 * gives a total order that every replica computes identically. (Java's String.compareTo and
 * TypeScript's {@code <} both compare UTF-16 code units, so Java and TypeScript agree.)
 */
public record CharId(long counter, String siteId) implements Comparable<CharId> {

    /** The virtual start of the document. "Insert after HEAD" means "insert at the very beginning". */
    public static final CharId HEAD = new CharId(0, "");

    private static final Comparator<CharId> ORDER =
            Comparator.comparingLong(CharId::counter).thenComparing(CharId::siteId);

    public CharId {
        if (siteId == null) {
            throw new IllegalArgumentException("siteId must not be null");
        }
    }

    @Override
    public int compareTo(CharId other) {
        return ORDER.compare(this, other);
    }

    @JsonIgnore // a helper, not part of the JSON format
    public boolean isHead() {
        return equals(HEAD);
    }

    @Override
    public String toString() {
        return isHead() ? "HEAD" : "(" + counter + "," + siteId + ")";
    }
}
