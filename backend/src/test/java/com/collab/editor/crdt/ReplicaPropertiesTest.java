package com.collab.editor.crdt;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Random;
import java.util.Set;
import net.jqwik.api.Arbitraries;
import net.jqwik.api.Arbitrary;
import net.jqwik.api.Combinators;
import net.jqwik.api.ForAll;
import net.jqwik.api.Property;
import net.jqwik.api.Provide;

/**
 * Property test: 3 replicas edit at random, ops are delivered in random order with duplicates, and
 * at the end every replica must show the same text.
 *
 * <p>jqwik generates hundreds of random scenarios. If one fails, it shrinks it to a small example.
 */
class ReplicaPropertiesTest {

    private static final int REPLICAS = 3;

    /**
     *
     * @param replica which replica acts (0..2)
     * @param kind 0-4 = local insert, 5-6 = local delete, 7-9 = deliver one message to this replica
     * @param pos random number used to choose the index / which message to deliver
     * @param ch character to insert
     */
    record Action(int replica, int kind, int pos, char ch) {}

    @Provide
    Arbitrary<List<Action>> scenarios() {
        Arbitrary<Action> action = Combinators.combine(
                        Arbitraries.integers().between(0, REPLICAS - 1),
                        Arbitraries.integers().between(0, 9),
                        Arbitraries.integers().between(0, 1000),
                        Arbitraries.chars().range('a', 'z'))
                .as(Action::new);
        return action.list().ofMinSize(1).ofMaxSize(80);
    }

    @Property(tries = 500)
    void replicasConvergeWithCausalDeliveryAndDuplicates(
            @ForAll("scenarios") List<Action> actions, @ForAll long seed) {
        checkConvergence(actions, seed, true);
    }

    @Property(tries = 500)
    void replicasConvergeWithAnyDeliveryOrderAndDuplicates(
            @ForAll("scenarios") List<Action> actions, @ForAll long seed) {
        checkConvergence(actions, seed, false);
    }

    // -------------------------- simulation

    /** A message waiting in a replica's inbox; {@code copies} is 2 when it will arrive twice. */
    private static final class Message {
        final Op op;
        int copies;

        Message(Op op, int copies) {
            this.op = op;
            this.copies = copies;
        }
    }

    /** Fake network: every op sent by one replica lands in the inbox of the other replicas. */
    private static final class Network {
        final Replica[] replicas = new Replica[REPLICAS];
        final List<List<Message>> inboxes = new ArrayList<>();
        /** Ids of characters each replica has (used to decide what a causal delivery may send). */
        final List<Set<CharId>> known = new ArrayList<>();
        final Random random;
        final boolean causal;

        Network(long seed, boolean causal) {
            this.random = new Random(seed);
            this.causal = causal;
            for (int i = 0; i < REPLICAS; i++) {
                replicas[i] = new Replica("site" + i);
                inboxes.add(new ArrayList<>());
                Set<CharId> ids = new HashSet<>();
                ids.add(CharId.HEAD);
                known.add(ids);
            }
        }

        void send(int from, Op op) {
            remember(from, op);
            for (int to = 0; to < REPLICAS; to++) {
                if (to != from) {
                    int copies = random.nextInt(4) == 0 ? 2 : 1; // ~25% of messages are duplicated
                    inboxes.get(to).add(new Message(op, copies));
                }
            }
        }

        /** Delivers one randomly chosen message to replica {@code to}. Returns false if none could be. */
        boolean deliverOne(int to, int pick) {
            List<Message> candidates = new ArrayList<>();
            for (Message m : inboxes.get(to)) {
                if (!causal || dependencyKnown(to, m.op)) {
                    candidates.add(m);
                }
            }
            if (candidates.isEmpty()) {
                return false;
            }
            Message m = candidates.get(pick % candidates.size());
            replicas[to].apply(m.op);
            remember(to, m.op);
            m.copies--;
            if (m.copies == 0) {
                inboxes.get(to).remove(m);
            }
            return true;
        }

        /** Delivers everything that is left, in random order. */
        void deliverAll() {
            for (int to = 0; to < REPLICAS; to++) {
                while (!inboxes.get(to).isEmpty()) {
                    boolean ok = deliverOne(to, random.nextInt(1_000_000));
                    assertThat(ok).as("causal delivery got stuck").isTrue();
                }
            }
        }

        private boolean dependencyKnown(int replica, Op op) {
            CharId dependency = switch (op) {
                case Insert ins -> ins.afterId();
                case Delete del -> del.targetId();
            };
            return known.get(replica).contains(dependency);
        }

        private void remember(int replica, Op op) {
            if (op instanceof Insert ins) {
                known.get(replica).add(ins.id());
            }
        }
    }

    private static void checkConvergence(List<Action> actions, long seed, boolean causal) {
        Network net = new Network(seed, causal);

        for (Action a : actions) {
            Replica r = net.replicas[a.replica()];
            String before = r.text();
            if (a.kind() <= 4) {
                int index = a.pos() % (r.length() + 1);
                net.send(a.replica(), r.localInsert(index, a.ch()));
                // The user's edit must land exactly where they typed it.
                assertThat(r.text()).isEqualTo(before.substring(0, index) + a.ch() + before.substring(index));
            } else if (a.kind() <= 6) {
                if (r.length() > 0) {
                    int index = a.pos() % r.length();
                    net.send(a.replica(), r.localDelete(index));
                    assertThat(r.text()).isEqualTo(before.substring(0, index) + before.substring(index + 1));
                }
            } else {
                net.deliverOne(a.replica(), a.pos());
            }
        }
        net.deliverAll();

        String expected = net.replicas[0].text();
        for (Replica r : net.replicas) {
            assertThat(r.text()).as("text of " + r.siteId()).isEqualTo(expected);
            assertThat(r.pendingCount()).as("pending of " + r.siteId()).isZero();
        }

        // A new replica loaded from a snapshot must be identical (this is how clients load a document).
        Replica fromSnapshot = new Replica("loader");
        net.replicas[0].snapshot().forEach(fromSnapshot::apply);
        assertThat(fromSnapshot.snapshot()).isEqualTo(net.replicas[0].snapshot());
    }
}
