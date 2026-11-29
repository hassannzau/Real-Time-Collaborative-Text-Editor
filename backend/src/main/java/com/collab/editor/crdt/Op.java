package com.collab.editor.crdt;

import com.fasterxml.jackson.annotation.JsonSubTypes;
import com.fasterxml.jackson.annotation.JsonTypeInfo;

/**
 * An operation that replicas send to each other. There are only two kinds: {@link Insert} and
 * {@link Delete}.
 *
 * <p>The Jackson annotations add a {@code "type"} field to the JSON so we know which kind it is:
 * {@code {"type":"insert", ...}} or {@code {"type":"delete", ...}}.
 */
@JsonTypeInfo(use = JsonTypeInfo.Id.NAME, property = "type")
@JsonSubTypes({
    @JsonSubTypes.Type(value = Insert.class, name = "insert"),
    @JsonSubTypes.Type(value = Delete.class, name = "delete")
})
public sealed interface Op permits Insert, Delete {}
