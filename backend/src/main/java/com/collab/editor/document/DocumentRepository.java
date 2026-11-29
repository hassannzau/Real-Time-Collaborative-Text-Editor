package com.collab.editor.document;

import org.springframework.data.jpa.repository.JpaRepository;

/** Spring Data generates the SQL for save / findById / existsById. */
public interface DocumentRepository extends JpaRepository<DocumentEntity, String> {}
