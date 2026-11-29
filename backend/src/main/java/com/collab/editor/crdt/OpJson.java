package com.collab.editor.crdt;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * Converts ops to and from JSON. The format is shared with the TypeScript frontend:
 *
 * <pre>
 * {"type":"insert","id":{"counter":2,"siteId":"A"},"afterId":{"counter":1,"siteId":"A"},"ch":"b"}
 * {"type":"delete","targetId":{"counter":2,"siteId":"A"}}
 * </pre>
 *
 * HEAD is written as {@code {"counter":0,"siteId":""}}.
 */
public final class OpJson {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    private OpJson() {}

    public static String toJson(Op op) {
        try {
            return MAPPER.writeValueAsString(op);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Cannot serialize op " + op, e);
        }
    }

    public static Op fromJson(String json) {
        try {
            return MAPPER.readValue(json, Op.class);
        } catch (JsonProcessingException e) {
            throw new IllegalArgumentException("Invalid op JSON: " + json, e);
        }
    }
}
