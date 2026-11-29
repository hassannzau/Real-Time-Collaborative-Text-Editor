package com.collab.editor.crdt;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class ReplicaTest {

    /** Types {@code text} at the end of the replica, one char at a time, and returns the ops. */
    private static List<Op> type(Replica r, String text) {
        List<Op> ops = new ArrayList<>();
        for (char c : text.toCharArray()) {
            ops.add(r.localInsert(r.length(), c));
        }
        return ops;
    }

    private static void applyAll(Replica r, List<Op> ops) {
        ops.forEach(r::apply);
    }

    // ------------------------------------------------------------------ local editing

    @Test
    void emptyReplicaHasEmptyText() {
        assertThat(new Replica("A").text()).isEmpty();
    }

    @Test
    void localInsertsBuildText() {
        Replica a = new Replica("A");
        a.localInsert(0, 'b');
        a.localInsert(0, 'a'); // at the start
        a.localInsert(2, 'd'); // at the end
        a.localInsert(2, 'c'); // in the middle
        assertThat(a.text()).isEqualTo("abcd");
    }

    @Test
    void localInsertReturnsOpWithNextIdAndLeftNeighbour() {
        Replica a = new Replica("A");
        Insert first = a.localInsert(0, 'x');
        Insert second = a.localInsert(1, 'y');
        assertThat(first).isEqualTo(new Insert(new CharId(1, "A"), CharId.HEAD, 'x'));
        assertThat(second).isEqualTo(new Insert(new CharId(2, "A"), new CharId(1, "A"), 'y'));
    }

    @Test
    void localDeleteRemovesVisibleCharAndReturnsOp() {
        Replica a = new Replica("A");
        type(a, "abc");
        Delete op = a.localDelete(1);
        assertThat(op).isEqualTo(new Delete(new CharId(2, "A")));
        assertThat(a.text()).isEqualTo("ac");
        assertThat(a.length()).isEqualTo(2);
    }

    @Test
    void indexesSkipTombstones() {
        Replica a = new Replica("A");
        type(a, "abc");
        a.localDelete(0); // "bc"
        a.localInsert(1, 'X'); // between b and c
        assertThat(a.text()).isEqualTo("bXc");
        a.localDelete(0); // delete b, not the tombstone a
        assertThat(a.text()).isEqualTo("Xc");
    }

    @Test
    void badIndexesThrow() {
        Replica a = new Replica("A");
        type(a, "ab");
        assertThatThrownBy(() -> a.localInsert(3, 'x')).isInstanceOf(IndexOutOfBoundsException.class);
        assertThatThrownBy(() -> a.localInsert(-1, 'x')).isInstanceOf(IndexOutOfBoundsException.class);
        assertThatThrownBy(() -> a.localDelete(2)).isInstanceOf(IndexOutOfBoundsException.class);
    }

    // ------------------------------------------------------------------ Lamport clock

    @Test
    void clockGrowsWithLocalInserts() {
        Replica a = new Replica("A");
        type(a, "abc");
        assertThat(a.clock()).isEqualTo(3);
    }

    @Test
    void clockJumpsToMaxOfRemoteCounter() {
        Replica a = new Replica("A");
        a.apply(new Insert(new CharId(5, "B"), CharId.HEAD, 'x'));
        assertThat(a.clock()).isEqualTo(5);
        Insert mine = a.localInsert(1, 'y');
        assertThat(mine.id()).isEqualTo(new CharId(6, "A"));
    }

    // ------------------------------------------------------------------ remote ops & insert rule

    @Test
    void remoteOpsReproduceSameText() {
        Replica a = new Replica("A");
        List<Op> ops = type(a, "hello");
        ops.add(a.localDelete(0));
        Replica b = new Replica("B");
        applyAll(b, ops);
        assertThat(b.text()).isEqualTo(a.text()).isEqualTo("ello");
    }

    @Test
    void concurrentInsertsAtSamePositionGetSameOrderEverywhere() {
        Replica a = new Replica("A");
        Replica b = new Replica("B");
        Insert fromA = a.localInsert(0, 'a'); // id (1,A)
        Insert fromB = b.localInsert(0, 'b'); // id (1,B)

        a.apply(fromB); // A receives B's op after its own
        b.apply(fromA); // B receives A's op after its own

        // (1,B) > (1,A), so 'b' comes first on both replicas.
        assertThat(a.text()).isEqualTo("ba");
        assertThat(b.text()).isEqualTo("ba");
    }

    @Test
    void concurrentInsertsInTheMiddleAreOrderedByIdBiggestFirst() {
        Replica a = new Replica("A");
        List<Op> base = type(a, "ac");
        Replica b = new Replica("B");
        applyAll(b, base);

        Insert x = a.localInsert(1, 'x'); // (3,A) after 'a'
        Insert y = b.localInsert(1, 'y'); // (3,B) after 'a'
        a.apply(y);
        b.apply(x);

        assertThat(a.text()).isEqualTo("ayxc");
        assertThat(b.text()).isEqualTo("ayxc");
    }

    @Test
    void concurrentTypedWordsAreNotInterleaved() {
        Replica a = new Replica("A");
        Replica b = new Replica("B");
        List<Op> fromA = type(a, "ab");
        List<Op> fromB = type(b, "xy");
        applyAll(a, fromB);
        applyAll(b, fromA);
        // B's block "xy" starts with the bigger id (1,B), and the whole block is skipped together.
        assertThat(a.text()).isEqualTo("xyab");
        assertThat(b.text()).isEqualTo("xyab");
    }

    @Test
    void biggerCounterBeatsBiggerSiteId() {
        Replica a = new Replica("A");
        a.localInsert(0, 'p'); // (1,A)
        a.localDelete(0);
        Insert q = a.localInsert(0, 'q'); // (2,A) after HEAD
        Replica b = new Replica("B");
        Insert r = b.localInsert(0, 'r'); // (1,B) after HEAD
        a.apply(r);
        // (2,A) > (1,B) because the counter is compared before the siteId.
        assertThat(a.text()).isEqualTo("qr");
        assertThat(q.id()).isGreaterThan(r.id());
    }

    // ------------------------------------------------------------------ tombstones

    @Test
    void deleteLeavesTombstoneThatCanStillBeInsertedAfter() {
        Replica a = new Replica("A");
        List<Op> ops = type(a, "abc");
        Replica b = new Replica("B");
        applyAll(b, ops);

        Delete delB = a.localDelete(1); // A deletes 'b'
        Insert afterB = b.localInsert(2, 'X'); // B concurrently types X after 'b'

        a.apply(afterB);
        b.apply(delB);

        assertThat(a.text()).isEqualTo("aXc");
        assertThat(b.text()).isEqualTo("aXc");
    }

    @Test
    void concurrentDeletesOfSameCharAreFine() {
        Replica a = new Replica("A");
        List<Op> ops = type(a, "abc");
        Replica b = new Replica("B");
        applyAll(b, ops);
        Delete d1 = a.localDelete(1);
        Delete d2 = b.localDelete(1);
        a.apply(d2);
        b.apply(d1);
        assertThat(a.text()).isEqualTo("ac");
        assertThat(b.text()).isEqualTo("ac");
    }

    // ------------------------------------------------------------------ idempotency

    @Test
    void applyingInsertTwiceChangesNothing() {
        Replica a = new Replica("A");
        List<Op> ops = type(a, "abc");
        Replica b = new Replica("B");
        applyAll(b, ops);
        applyAll(b, ops);
        assertThat(b.text()).isEqualTo("abc");
        assertThat(b.pendingCount()).isZero();
    }

    @Test
    void applyingDeleteTwiceChangesNothing() {
        Replica a = new Replica("A");
        List<Op> ops = type(a, "abc");
        Delete del = a.localDelete(0);
        a.apply(del);
        assertThat(a.text()).isEqualTo("bc");
    }

    @Test
    void applyingOwnOpAgainChangesNothing() {
        Replica a = new Replica("A");
        Insert op = a.localInsert(0, 'x');
        a.apply(op);
        assertThat(a.text()).isEqualTo("x");
    }

    @Test
    void deletingHeadIsIgnored() {
        Replica a = new Replica("A");
        type(a, "ab");
        a.apply(new Delete(CharId.HEAD));
        assertThat(a.text()).isEqualTo("ab");
    }

    // ------------------------------------------------------------------ pending buffer

    @Test
    void insertWithMissingParentWaitsInPendingBuffer() {
        Replica a = new Replica("A");
        List<Op> ops = type(a, "abc");
        Replica b = new Replica("B");

        b.apply(ops.get(2)); // 'c' arrives first: its parent 'b' is missing
        assertThat(b.text()).isEmpty();
        assertThat(b.pendingCount()).isEqualTo(1);

        b.apply(ops.get(1)); // 'b' arrives: its parent 'a' is still missing
        assertThat(b.pendingCount()).isEqualTo(2);

        b.apply(ops.get(0)); // 'a' arrives: now everything can be applied
        assertThat(b.text()).isEqualTo("abc");
        assertThat(b.pendingCount()).isZero();
    }

    @Test
    void deleteBeforeInsertWaitsInPendingBuffer() {
        Replica a = new Replica("A");
        Insert ins = a.localInsert(0, 'x');
        Delete del = a.localDelete(0);

        Replica b = new Replica("B");
        b.apply(del);
        assertThat(b.pendingCount()).isEqualTo(1);
        b.apply(ins);
        assertThat(b.text()).isEmpty();
        assertThat(b.pendingCount()).isZero();
    }

    @Test
    void sameMissingOpTwiceIsBufferedOnce() {
        Replica a = new Replica("A");
        List<Op> ops = type(a, "ab");
        Replica b = new Replica("B");
        b.apply(ops.get(1));
        b.apply(ops.get(1));
        assertThat(b.pendingCount()).isEqualTo(1);
    }

    // ------------------------------------------------------------------ knows()

    @Test
    void knowsAppliedInsertsAndDeletes() {
        Replica a = new Replica("A");
        Insert ins = a.localInsert(0, 'x');
        Insert other = new Insert(new CharId(9, "B"), CharId.HEAD, 'y');
        assertThat(a.knows(ins)).isTrue();
        assertThat(a.knows(other)).isFalse();

        Delete del = new Delete(ins.id());
        assertThat(a.knows(del)).isFalse(); // 'x' is still visible
        a.apply(del);
        assertThat(a.knows(del)).isTrue();
    }

    @Test
    void knowsPendingOps() {
        Replica a = new Replica("A");
        Insert orphan = new Insert(new CharId(2, "B"), new CharId(1, "B"), 'z');
        assertThat(a.knows(orphan)).isFalse();
        a.apply(orphan); // goes to pending
        assertThat(a.knows(orphan)).isTrue();
    }

    @Test
    void knowsDeleteOfHead() {
        assertThat(new Replica("A").knows(new Delete(CharId.HEAD))).isTrue();
    }

    // ------------------------------------------------------------------ snapshot()

    @Test
    void snapshotOfEmptyReplicaIsEmpty() {
        assertThat(new Replica("A").snapshot()).isEmpty();
    }

    @Test
    void snapshotRebuildsSameTextAndTombstones() {
        Replica a = new Replica("A");
        type(a, "abc");
        a.localDelete(1); // 'b' becomes a tombstone: "ac"
        a.localInsert(1, 'X'); // "aXc"

        Replica copy = new Replica("C");
        applyAll(copy, a.snapshot());
        assertThat(copy.text()).isEqualTo(a.text()).isEqualTo("aXc");
        assertThat(copy.snapshot()).isEqualTo(a.snapshot());
        assertThat(copy.clock()).isEqualTo(a.clock());
    }

    @Test
    void replicaFromSnapshotKeepsConvergingWithLaterOps() {
        Replica a = new Replica("A");
        type(a, "ac");
        Replica copy = new Replica("C");
        applyAll(copy, a.snapshot());

        // A concurrent insert from a third replica that only knew the old ids.
        Insert y = new Insert(new CharId(3, "B"), new CharId(1, "A"), 'y');
        Insert x = a.localInsert(1, 'x'); // (3,A) after 'a'
        copy.apply(x);
        copy.apply(y);
        a.apply(y);
        assertThat(copy.text()).isEqualTo(a.text()).isEqualTo("ayxc");
    }

    @Test
    void snapshotKeepsPendingOps() {
        Replica a = new Replica("A");
        Insert orphan = new Insert(new CharId(2, "B"), new CharId(1, "B"), 'z');
        a.apply(orphan);
        assertThat(a.snapshot()).containsExactly(orphan);
    }

    @Test
    void siteIdMustNotBeEmpty() {
        assertThatThrownBy(() -> new Replica("")).isInstanceOf(IllegalArgumentException.class);
    }
}
