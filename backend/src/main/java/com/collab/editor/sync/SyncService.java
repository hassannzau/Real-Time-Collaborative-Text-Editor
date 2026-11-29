package com.collab.editor.sync;

import com.collab.editor.crdt.CharId;
import com.collab.editor.crdt.Delete;
import com.collab.editor.crdt.Insert;
import com.collab.editor.crdt.Op;
import com.collab.editor.crdt.OpJson;
import com.collab.editor.crdt.Replica;
import com.collab.editor.document.DocumentRepository;
import com.collab.editor.document.OperationEntity;
import com.collab.editor.document.OperationRepository;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Service;

/**
 * The heart of the server.
 *
 * <p>For every open document it keeps one Java {@link Replica} in memory (the "server copy") and
 * the last seq number given out. The first time a document is used, its Replica is rebuilt by
 * replaying its op log from the database.
 *
 * <p>For each op a client sends:
 *
 * <ol>
 *   <li>if the server copy already knows it (duplicate, e.g. resent after a reconnect) skip it;
 *   <li>otherwise apply it, give it the next seq, save it in the {@code operations} table;
 *   <li>broadcast {@code {seq, op}} to everybody on /topic/doc/{id}, including the sender, who
 *       uses it as the acknowledgement.
 * </ol>
 *
 * <p>All work on one document happens inside {@code synchronized (doc)}, so two clients sending
 * at the same time are handled one after the other and seq numbers never clash. Different
 * documents don't block each other.
 */
@Service
public class SyncService {

    /** In-memory state of one open document. */
    private static final class OpenDocument {
        final Replica replica = new Replica("server");
        long lastSeq = 0;
    }

    /** What GET /api/documents/{id} needs, read at one consistent moment. */
    public record Snapshot(String text, List<Op> state, long lastSeq) {}

    private final DocumentRepository documents;
    private final OperationRepository operations;
    private final SimpMessagingTemplate messaging;
    private final Map<String, OpenDocument> open = new ConcurrentHashMap<>();

    public SyncService(
            DocumentRepository documents, OperationRepository operations, SimpMessagingTemplate messaging) {
        this.documents = documents;
        this.operations = operations;
        this.messaging = messaging;
    }

    /** Text, CRDT state and last seq of a document. */
    public Snapshot snapshot(String documentId) {
        OpenDocument doc = load(documentId);
        synchronized (doc) {
            return new Snapshot(doc.replica.text(), doc.replica.snapshot(), doc.lastSeq);
        }
    }

    /**
     * Handles a batch of ops from a client. Returns the ops that were new (with their seq); those
     * have been saved and broadcast.
     */
    public List<SequencedOp> submit(String documentId, List<Op> ops) {
        OpenDocument doc = load(documentId);
        List<SequencedOp> accepted = new ArrayList<>();
        synchronized (doc) {
            try {
                for (Op op : ops) {
                    if (!isValid(op) || doc.replica.knows(op)) {
                        continue; // invalid or duplicate: nothing to do
                    }
                    doc.replica.apply(op);
                    long seq = doc.lastSeq + 1;
                    operations.save(new OperationEntity(documentId, seq, OpJson.toJson(op)));
                    doc.lastSeq = seq;
                    SequencedOp sop = new SequencedOp(seq, op);
                    // Broadcast right after saving, while holding the lock, so clients receive
                    // ops in seq order and an op is never broadcast before it is saved.
                    messaging.convertAndSend("/topic/doc/" + documentId, sop);
                    accepted.add(sop);
                }
            } catch (RuntimeException e) {
                // The database failed half-way. Forget the in-memory copy so the next request
                // reloads it from the database, which is the source of truth.
                open.remove(documentId);
                throw e;
            }
        }
        return accepted;
    }

    /** The ops of a document with seq > {@code lastSeq}, oldest first (for a client that joins). */
    public List<SequencedOp> opsAfter(String documentId, long lastSeq) {
        if (!documents.existsById(documentId)) {
            throw new DocumentNotFoundException(documentId);
        }
        return operations.findByDocumentIdAndSeqGreaterThanOrderBySeqAsc(documentId, lastSeq).stream()
                .map(e -> new SequencedOp(e.getSeq(), OpJson.fromJson(e.getOpJson())))
                .toList();
    }

    /** Forgets all in-memory copies, as if the server had restarted. Used by tests. */
    void forgetAll() {
        open.clear();
    }

    /** Returns the in-memory copy of a document, loading it from the database the first time. */
    private OpenDocument load(String documentId) {
        OpenDocument doc = open.get(documentId);
        if (doc != null) {
            return doc;
        }
        if (!documents.existsById(documentId)) {
            throw new DocumentNotFoundException(documentId);
        }
        // computeIfAbsent makes sure that two threads loading at the same time share one copy.
        return open.computeIfAbsent(documentId, id -> {
            OpenDocument fresh = new OpenDocument();
            for (OperationEntity e : operations.findByDocumentIdOrderBySeqAsc(id)) {
                fresh.replica.apply(OpJson.fromJson(e.getOpJson()));
                fresh.lastSeq = e.getSeq();
            }
            return fresh;
        });
    }

    /** Rejects ops that no well-behaved client can produce. */
    private static boolean isValid(Op op) {
        return switch (op) {
            case Insert ins -> isRealId(ins.id()) && ins.afterId() != null;
            case Delete del -> isRealId(del.targetId());
        };
    }

    private static boolean isRealId(CharId id) {
        return id != null && id.counter() > 0 && !id.siteId().isEmpty();
    }
}
