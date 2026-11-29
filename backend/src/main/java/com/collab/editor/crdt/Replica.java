package com.collab.editor.crdt;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * One copy of the shared text, using the RGA (Replicated Growable Array) algorithm.
 *
 * <h2>Data structure</h2>
 *
 * <ul>
 *   <li>A singly linked list of {@link Node}s, starting at a fixed HEAD node. Every character ever
 *       inserted stays in the list; deleted ones are only marked as tombstones.
 *   <li>A HashMap from {@link CharId} to its node, so we can find "the node with id X" quickly.
 *   <li>A Lamport clock, used to give new characters an id.
 *   <li>A pending buffer for ops that arrived before the character they refer to.
 * </ul>
 *
 * <h2>Lamport clock</h2>
 *
 * Before creating a character the replica does {@code clock = clock + 1} and uses
 * {@code (clock, siteId)} as the id. When it sees a remote character with id {@code (c, s)} it does
 * {@code clock = max(clock, c)}. Result: a new character always has a bigger counter than every
 * character its creator had already seen, in particular the one it was inserted after.
 *
 * <h2>Insert rule</h2>
 *
 * See {@link #integrateInsert(Insert)}.
 */
public final class Replica {

    /** One character in the linked list. */
    private static final class Node {
        final CharId id;
        final char ch;
        boolean deleted;
        Node next;

        Node(CharId id, char ch) {
            this.id = id;
            this.ch = ch;
        }
    }

    private final String siteId;
    private final Node head = new Node(CharId.HEAD, '\0');
    private final Map<CharId, Node> nodes = new HashMap<>();
    private final List<Op> pending = new ArrayList<>();
    private long clock = 0;

    public Replica(String siteId) {
        if (siteId == null || siteId.isEmpty()) {
            throw new IllegalArgumentException("siteId must be a non-empty string");
        }
        this.siteId = siteId;
        nodes.put(CharId.HEAD, head);
    }

    public String siteId() {
        return siteId;
    }

    /** Current Lamport clock value (the counter of the last id this replica created or saw). */
    public long clock() {
        return clock;
    }

    /** Number of ops waiting for a missing character. */
    public int pendingCount() {
        return pending.size();
    }

    // ------------------------------------------------------------------ local edits

    /**
     * The local user typed {@code ch} at visible position {@code index} (0 = before the first
     * character). Applies the change here and returns the op to send to the other replicas.
     */
    public Insert localInsert(int index, char ch) {
        if (index < 0 || index > length()) {
            throw new IndexOutOfBoundsException("insert index " + index + ", length " + length());
        }
        // The new character goes right after the visible character at index-1 (or after HEAD).
        CharId afterId = index == 0 ? CharId.HEAD : visibleNodeAt(index - 1).id;
        clock++;
        Insert op = new Insert(new CharId(clock, siteId), afterId, ch);
        apply(op);
        return op;
    }

    /**
     * The local user deleted the visible character at {@code index}. Applies the change here and
     * returns the op to send to the other replicas.
     */
    public Delete localDelete(int index) {
        if (index < 0 || index >= length()) {
            throw new IndexOutOfBoundsException("delete index " + index + ", length " + length());
        }
        Delete op = new Delete(visibleNodeAt(index).id);
        apply(op);
        return op;
    }

    // ------------------------------------------------------------------ remote ops

    /**
     * Applies an op (from any replica, in any order, possibly more than once).
     *
     * <ul>
     *   <li>Idempotent: an op that was already applied changes nothing.
     *   <li>If the op refers to a character we don't have yet, it is stored in the pending buffer
     *       and retried each time another op is applied.
     * </ul>
     */
    public void apply(Op op) {
        if (!tryApply(op)) {
            if (!pending.contains(op)) {
                pending.add(op);
            }
            return;
        }
        retryPending();
    }

    /** Returns false if the op must wait because a character it needs is missing. */
    private boolean tryApply(Op op) {
        return switch (op) {
            case Insert ins -> {
                if (nodes.containsKey(ins.id())) {
                    yield true; // already applied: duplicate, ignore
                }
                if (!nodes.containsKey(ins.afterId())) {
                    yield false; // the character we must go after hasn't arrived yet
                }
                integrateInsert(ins);
                yield true;
            }
            case Delete del -> {
                Node target = nodes.get(del.targetId());
                if (target == null) {
                    yield false; // can't delete what hasn't arrived yet
                }
                if (target != head) {
                    target.deleted = true; // tombstone; doing this twice changes nothing
                }
                yield true;
            }
        };
    }

    /** Keeps applying pending ops until none of them can make progress. */
    private void retryPending() {
        boolean progress = true;
        while (progress && !pending.isEmpty()) {
            progress = false;
            for (Op op : new ArrayList<>(pending)) {
                if (tryApply(op)) {
                    pending.remove(op);
                    progress = true;
                }
            }
        }
    }

    /**
     * THE INSERT RULE.
     *
     * <p>We want to put the new character N right after its parent P (= the node with
     * {@code afterId}). But other characters may already sit right after P: characters that were
     * inserted after P concurrently with N (siblings of N), and characters typed after those.
     *
     * <p>Rule: starting at P, skip every following node whose id is BIGGER than N's id; stop at the
     * first node whose id is smaller, and insert N there.
     *
     * <p>Why this gives the same order on every replica:
     *
     * <ol>
     *   <li>Siblings (all inserted after the same P) end up sorted by id, biggest first. The
     *       comparison of two ids gives the same answer everywhere, so every replica builds the same
     *       order no matter in which order the siblings arrived.
     *   <li>A character typed after a sibling S has a bigger counter than S (Lamport clock), so if S
     *       is bigger than N then everything typed after S is also bigger than N. We skip the whole
     *       "block" that belongs to S, and N lands after it. Blocks are never split, so text typed by
     *       one user stays together.
     *   <li>A character that was already in the document when N was created (for example the old
     *       character after P) has a smaller counter than N, so we stop there: N goes right after P
     *       and before the old text, which is exactly where the user typed it.
     * </ol>
     *
     * <p>Example: "ac" exists. User A types x after 'a', user B types y after 'a' at the same time.
     * x = (3,A), y = (3,B). Same counter, so compare siteIds: "B" > "A", so y > x. Every replica
     * ends with "ayxc".
     */
    private void integrateInsert(Insert ins) {
        Node prev = nodes.get(ins.afterId());
        while (prev.next != null && prev.next.id.compareTo(ins.id()) > 0) {
            prev = prev.next;
        }
        Node node = new Node(ins.id(), ins.ch());
        node.next = prev.next;
        prev.next = node;
        nodes.put(ins.id(), node);

        clock = Math.max(clock, ins.id().counter()); // Lamport: we have now seen this counter
    }

    // ------------------------------------------------------------------ reading

    /** The visible text (all characters that are not tombstones). */
    public String text() {
        StringBuilder sb = new StringBuilder();
        for (Node n = head.next; n != null; n = n.next) {
            if (!n.deleted) {
                sb.append(n.ch);
            }
        }
        return sb.toString();
    }

    /** Number of visible characters. */
    public int length() {
        int count = 0;
        for (Node n = head.next; n != null; n = n.next) {
            if (!n.deleted) {
                count++;
            }
        }
        return count;
    }

    /** The node of the visible character at {@code index} (tombstones are not counted). */
    private Node visibleNodeAt(int index) {
        int i = 0;
        for (Node n = head.next; n != null; n = n.next) {
            if (!n.deleted) {
                if (i == index) {
                    return n;
                }
                i++;
            }
        }
        throw new IndexOutOfBoundsException("index " + index);
    }

    // ------------------------------------------------------------------ helpers for the server

    /**
     * True if applying {@code op} would change nothing, because it was already applied (or is
     * already waiting in the pending buffer). The server uses this to skip duplicate ops instead of
     * saving them twice.
     *
     * <p>A delete of a character that is already a tombstone also counts as known: applying it
     * again would not change anything.
     */
    public boolean knows(Op op) {
        if (pending.contains(op)) {
            return true;
        }
        return switch (op) {
            case Insert ins -> nodes.containsKey(ins.id());
            case Delete del -> {
                Node target = nodes.get(del.targetId());
                yield target != null && (target.deleted || target == head);
            }
        };
    }

    /**
     * The whole state of this replica as a list of ops. Applying them, in order, to a new empty
     * replica rebuilds exactly the same linked list (same order, same tombstones).
     *
     * <p>How: walk the list and, for each node, emit "insert it after the node before it", plus a
     * delete if it is a tombstone. When the new replica applies such an insert, its parent is the
     * last node of its list, so nothing follows it and the insert rule puts it right there.
     * Pending ops are added at the end so they are not lost.
     */
    public List<Op> snapshot() {
        List<Op> ops = new ArrayList<>();
        Node prev = head;
        for (Node n = head.next; n != null; n = n.next) {
            ops.add(new Insert(n.id, prev.id, n.ch));
            if (n.deleted) {
                ops.add(new Delete(n.id));
            }
            prev = n;
        }
        ops.addAll(pending);
        return ops;
    }
}
