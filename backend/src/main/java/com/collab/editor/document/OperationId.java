package com.collab.editor.document;

import java.io.Serializable;

/** The primary key of the {@code operations} table: (document_id, seq). JPA needs it as a class. */
public record OperationId(String documentId, long seq) implements Serializable {}
