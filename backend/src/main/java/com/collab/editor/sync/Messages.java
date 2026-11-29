package com.collab.editor.sync;

import com.collab.editor.crdt.Op;
import java.util.List;

/** The small message types exchanged over STOMP (all sent as JSON). */
public final class Messages {

    private Messages() {}

    /** Client → /app/doc/{id}/ops. JSON: {@code {"ops":[op, op, ...]}} */
    public record OpBatch(List<Op> ops) {}

    /** Client → /app/doc/{id}/join. "I already have everything up to lastSeq." */
    public record JoinRequest(long lastSeq) {}

    /** Server → /user/queue/doc. The ops this client missed, oldest first. */
    public record CatchUp(String documentId, List<SequencedOp> ops) {}

    /** Server → /user/queue/errors when a client message cannot be handled. */
    public record ErrorMessage(String message) {}
}
