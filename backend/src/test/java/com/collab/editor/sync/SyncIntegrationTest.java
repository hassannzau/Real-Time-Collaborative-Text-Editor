package com.collab.editor.sync;

import static org.assertj.core.api.Assertions.assertThat;

import com.collab.editor.crdt.CharId;
import com.collab.editor.crdt.Delete;
import com.collab.editor.crdt.Insert;
import com.collab.editor.crdt.Op;
import com.collab.editor.sync.Messages.CatchUp;
import com.collab.editor.sync.Messages.JoinRequest;
import com.collab.editor.sync.Messages.OpBatch;
import com.collab.editor.web.DocumentController.CreateResponse;
import com.collab.editor.web.DocumentController.DocumentResponse;
import java.lang.reflect.Type;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.messaging.converter.MappingJackson2MessageConverter;
import org.springframework.messaging.simp.stomp.StompFrameHandler;
import org.springframework.messaging.simp.stomp.StompHeaders;
import org.springframework.messaging.simp.stomp.StompSession;
import org.springframework.messaging.simp.stomp.StompSessionHandlerAdapter;
import org.springframework.messaging.simp.user.SimpUserRegistry;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.web.socket.client.standard.StandardWebSocketClient;
import org.springframework.web.socket.messaging.WebSocketStompClient;

/**
 * Starts the whole backend on a random port against a real database (profile "test"), then talks
 * to it like the frontend will: REST for create/load, STOMP for live ops.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class SyncIntegrationTest {

    private static final long TIMEOUT_SECONDS = 5;

    @LocalServerPort
    private int port;

    @Autowired
    private TestRestTemplate rest;

    @Autowired
    private SyncService syncService;

    @Autowired
    private SimpUserRegistry userRegistry;

    private WebSocketStompClient stompClient;
    private final List<StompSession> sessions = new ArrayList<>();

    @BeforeEach
    void setUp() {
        stompClient = new WebSocketStompClient(new StandardWebSocketClient());
        stompClient.setMessageConverter(new MappingJackson2MessageConverter());
    }

    @AfterEach
    void tearDown() {
        sessions.forEach(s -> {
            if (s.isConnected()) {
                s.disconnect();
            }
        });
        stompClient.stop();
    }

    // ------------------------------------------------------------------ REST

    @Test
    void newDocumentIsEmpty() {
        String id = createDocument("My notes");
        DocumentResponse doc = getDocument(id);
        assertThat(doc.title()).isEqualTo("My notes");
        assertThat(doc.text()).isEmpty();
        assertThat(doc.state()).isEmpty();
        assertThat(doc.lastSeq()).isZero();
    }

    @Test
    void createWithoutBodyUsesDefaultTitle() {
        ResponseEntity<CreateResponse> res = rest.postForEntity(url("/api/documents"), null, CreateResponse.class);
        assertThat(res.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        assertThat(getDocument(res.getBody().id()).title()).isEqualTo("Untitled document");
    }

    @Test
    void unknownDocumentIs404() {
        ResponseEntity<String> res = rest.getForEntity(url("/api/documents/does-not-exist"), String.class);
        assertThat(res.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
    }

    // ------------------------------------------------------------------ live sync

    @Test
    void twoClientsSeeEachOthersOps() throws Exception {
        String id = createDocument("live");
        StompSession alice = connect();
        StompSession bob = connect();
        BlockingQueue<SequencedOp> aliceInbox = subscribe(alice, "/topic/doc/" + id, SequencedOp.class);
        BlockingQueue<SequencedOp> bobInbox = subscribe(bob, "/topic/doc/" + id, SequencedOp.class);
        waitForSubscribers("/topic/doc/" + id, 2);

        Insert h = new Insert(new CharId(1, "alice"), CharId.HEAD, 'h');
        alice.send("/app/doc/" + id + "/ops", new OpBatch(List.of(h)));

        // Bob receives Alice's insert, and Alice gets it back too (her acknowledgement).
        assertThat(bobInbox.poll(TIMEOUT_SECONDS, TimeUnit.SECONDS)).isEqualTo(new SequencedOp(1, h));
        assertThat(aliceInbox.poll(TIMEOUT_SECONDS, TimeUnit.SECONDS)).isEqualTo(new SequencedOp(1, h));

        // Bob answers with a batch of two ops.
        Insert i = new Insert(new CharId(2, "bob"), h.id(), 'i');
        Insert excl = new Insert(new CharId(3, "bob"), i.id(), '!');
        bob.send("/app/doc/" + id + "/ops", new OpBatch(List.of(i, excl)));
        assertThat(aliceInbox.poll(TIMEOUT_SECONDS, TimeUnit.SECONDS)).isEqualTo(new SequencedOp(2, i));
        assertThat(aliceInbox.poll(TIMEOUT_SECONDS, TimeUnit.SECONDS)).isEqualTo(new SequencedOp(3, excl));

        assertThat(getDocument(id).text()).isEqualTo("hi!");
        assertThat(getDocument(id).lastSeq()).isEqualTo(3);
    }

    @Test
    void duplicateOpsAreNotSavedOrBroadcastAgain() throws Exception {
        String id = createDocument("dups");
        StompSession alice = connect();
        BlockingQueue<SequencedOp> inbox = subscribe(alice, "/topic/doc/" + id, SequencedOp.class);
        waitForSubscribers("/topic/doc/" + id, 1);

        Insert a = new Insert(new CharId(1, "alice"), CharId.HEAD, 'a');
        Delete delA = new Delete(a.id());
        Insert b = new Insert(new CharId(2, "alice"), a.id(), 'b');
        // Resent after a reconnect: 'a' twice, the delete twice.
        alice.send("/app/doc/" + id + "/ops", new OpBatch(List.of(a, a, delA)));
        alice.send("/app/doc/" + id + "/ops", new OpBatch(List.of(a, delA, b)));

        assertThat(inbox.poll(TIMEOUT_SECONDS, TimeUnit.SECONDS)).isEqualTo(new SequencedOp(1, a));
        assertThat(inbox.poll(TIMEOUT_SECONDS, TimeUnit.SECONDS)).isEqualTo(new SequencedOp(2, delA));
        assertThat(inbox.poll(TIMEOUT_SECONDS, TimeUnit.SECONDS)).isEqualTo(new SequencedOp(3, b));
        assertThat(inbox.poll(300, TimeUnit.MILLISECONDS)).isNull();

        DocumentResponse doc = getDocument(id);
        assertThat(doc.text()).isEqualTo("b");
        assertThat(doc.lastSeq()).isEqualTo(3);
    }

    @Test
    void joinSendsMissedOpsOnlyToTheJoiningClient() throws Exception {
        String id = createDocument("join");
        StompSession alice = connect();
        BlockingQueue<SequencedOp> aliceTopic = subscribe(alice, "/topic/doc/" + id, SequencedOp.class);
        BlockingQueue<CatchUp> aliceQueue = subscribe(alice, "/user/queue/doc", CatchUp.class);
        waitForSubscribers("/topic/doc/" + id, 1);

        List<Op> ops = List.of(
                new Insert(new CharId(1, "alice"), CharId.HEAD, 'o'),
                new Insert(new CharId(2, "alice"), new CharId(1, "alice"), 'k'));
        alice.send("/app/doc/" + id + "/ops", new OpBatch(ops));
        aliceTopic.poll(TIMEOUT_SECONDS, TimeUnit.SECONDS);
        aliceTopic.poll(TIMEOUT_SECONDS, TimeUnit.SECONDS);

        // Bob joins late, knowing nothing (lastSeq 0), then again knowing only seq 1.
        StompSession bob = connect();
        BlockingQueue<CatchUp> bobQueue = subscribe(bob, "/user/queue/doc", CatchUp.class);
        waitForSubscribers("/user/queue/doc", 2);

        bob.send("/app/doc/" + id + "/join", new JoinRequest(0));
        CatchUp all = bobQueue.poll(TIMEOUT_SECONDS, TimeUnit.SECONDS);
        assertThat(all).isEqualTo(new CatchUp(id, List.of(new SequencedOp(1, ops.get(0)), new SequencedOp(2, ops.get(1)))));

        bob.send("/app/doc/" + id + "/join", new JoinRequest(1));
        CatchUp rest = bobQueue.poll(TIMEOUT_SECONDS, TimeUnit.SECONDS);
        assertThat(rest).isEqualTo(new CatchUp(id, List.of(new SequencedOp(2, ops.get(1)))));

        // Alice did not receive Bob's catch-up messages.
        assertThat(aliceQueue.poll(300, TimeUnit.MILLISECONDS)).isNull();
    }

    @Test
    void textSurvivesARestartOfTheService() throws Exception {
        String id = createDocument("restart");
        StompSession alice = connect();
        BlockingQueue<SequencedOp> inbox = subscribe(alice, "/topic/doc/" + id, SequencedOp.class);
        waitForSubscribers("/topic/doc/" + id, 1);

        List<Op> ops = new ArrayList<>();
        CharId prev = CharId.HEAD;
        String word = "persist";
        for (int i = 0; i < word.length(); i++) {
            CharId cid = new CharId(i + 1, "alice");
            ops.add(new Insert(cid, prev, word.charAt(i)));
            prev = cid;
        }
        ops.add(new Delete(new CharId(1, "alice"))); // delete the 'p' -> tombstone in the database
        alice.send("/app/doc/" + id + "/ops", new OpBatch(ops));
        for (int i = 0; i < ops.size(); i++) {
            assertThat(inbox.poll(TIMEOUT_SECONDS, TimeUnit.SECONDS)).isNotNull();
        }
        DocumentResponse before = getDocument(id);
        assertThat(before.text()).isEqualTo("ersist");

        syncService.forgetAll(); // the in-memory Replicas are gone, like after a restart

        DocumentResponse after = getDocument(id);
        assertThat(after.text()).isEqualTo("ersist");
        assertThat(after.lastSeq()).isEqualTo(before.lastSeq());
        assertThat(after.state()).isEqualTo(before.state());
    }

    // ------------------------------------------------------------------ helpers

    private String url(String path) {
        return "http://localhost:" + port + path;
    }

    private String createDocument(String title) {
        ResponseEntity<CreateResponse> res =
                rest.postForEntity(url("/api/documents"), Map.of("title", title), CreateResponse.class);
        assertThat(res.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        return res.getBody().id();
    }

    private DocumentResponse getDocument(String id) {
        ResponseEntity<DocumentResponse> res = rest.getForEntity(url("/api/documents/" + id), DocumentResponse.class);
        assertThat(res.getStatusCode()).isEqualTo(HttpStatus.OK);
        return res.getBody();
    }

    private StompSession connect() throws Exception {
        StompSession session = stompClient
                .connectAsync("ws://localhost:" + port + "/ws", new StompSessionHandlerAdapter() {})
                .get(TIMEOUT_SECONDS, TimeUnit.SECONDS);
        sessions.add(session);
        return session;
    }

    /** Subscribes and returns a queue that fills up with every message received there. */
    private static <T> BlockingQueue<T> subscribe(StompSession session, String destination, Class<T> type) {
        BlockingQueue<T> queue = new LinkedBlockingQueue<>();
        session.subscribe(destination, new StompFrameHandler() {
            @Override
            public Type getPayloadType(StompHeaders headers) {
                return type;
            }

            @Override
            public void handleFrame(StompHeaders headers, Object payload) {
                queue.add(type.cast(payload));
            }
        });
        return queue;
    }

    /** Subscribing is asynchronous: wait until the server has registered the subscriptions. */
    private void waitForSubscribers(String destination, int count) throws InterruptedException {
        long deadline = System.currentTimeMillis() + TIMEOUT_SECONDS * 1000;
        while (userRegistry.findSubscriptions(s -> s.getDestination().equals(destination)).size() < count) {
            if (System.currentTimeMillis() > deadline) {
                throw new AssertionError("subscriptions to " + destination + " not registered in time");
            }
            Thread.sleep(20);
        }
    }
}
