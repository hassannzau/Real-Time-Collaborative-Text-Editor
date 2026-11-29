package com.collab.editor.web;

import com.collab.editor.sync.Messages.CatchUp;
import com.collab.editor.sync.Messages.ErrorMessage;
import com.collab.editor.sync.Messages.JoinRequest;
import com.collab.editor.sync.Messages.OpBatch;
import com.collab.editor.sync.SyncService;
import java.security.Principal;
import org.springframework.messaging.handler.annotation.DestinationVariable;
import org.springframework.messaging.handler.annotation.MessageExceptionHandler;
import org.springframework.messaging.handler.annotation.MessageMapping;
import org.springframework.messaging.handler.annotation.Payload;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.messaging.simp.annotation.SendToUser;
import org.springframework.stereotype.Controller;

/**
 * Receives STOMP messages from clients.
 *
 * <p>Expected client order: subscribe to /topic/doc/{id} and /user/queue/doc FIRST, then send the
 * join. Then nothing is missed: an op saved before the join query is in the catch-up list, and an
 * op saved after it arrives on the topic (possibly both, which is harmless because applying an op
 * twice changes nothing).
 */
@Controller
public class SyncController {

    private final SyncService sync;
    private final SimpMessagingTemplate messaging;

    public SyncController(SyncService sync, SimpMessagingTemplate messaging) {
        this.sync = sync;
        this.messaging = messaging;
    }

    /** A batch of local edits from a client. Accepted ops are broadcast by the SyncService. */
    @MessageMapping("/doc/{id}/ops")
    public void ops(@DestinationVariable String id, @Payload OpBatch batch) {
        if (batch.ops() != null) {
            sync.submit(id, batch.ops());
        }
    }

    /** A client (re)joins: send it, and only it, every op after its lastSeq. */
    @MessageMapping("/doc/{id}/join")
    public void join(@DestinationVariable String id, @Payload JoinRequest join, Principal user) {
        CatchUp catchUp = new CatchUp(id, sync.opsAfter(id, join.lastSeq()));
        messaging.convertAndSendToUser(user.getName(), "/queue/doc", catchUp);
    }

    /** Any error while handling a message is reported to the sender only. */
    @MessageExceptionHandler
    @SendToUser(destinations = "/queue/errors", broadcast = false)
    public ErrorMessage error(Exception e) {
        return new ErrorMessage(e.getMessage());
    }
}
