package com.collab.editor.sync;

import com.collab.editor.crdt.Op;

/**
 * An op together with its position in the document's op log. Broadcast on /topic/doc/{id}.
 * JSON: {@code {"seq":12,"op":{"type":"insert",...}}}
 */
public record SequencedOp(long seq, Op op) {}
