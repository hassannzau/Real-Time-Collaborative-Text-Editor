package com.collab.editor.crdt;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestFactory;

/**
 * Runs every file in the shared folder test-vectors/ (the same files are used by the TypeScript
 * tests). Each file has a list of ops and the text that must come out.
 *
 * <p>Each vector is checked three ways: ops in file order, ops in reverse order (exercises the
 * pending buffer), and every op applied twice (idempotency).
 */
class TestVectorsTest {

    private static final Path VECTORS_DIR = Path.of("..", "test-vectors");
    private static final ObjectMapper MAPPER = new ObjectMapper();

    record Vector(String name, List<Op> ops, String expectedText) {}

    private static List<Path> vectorFiles() throws IOException {
        try (Stream<Path> files = Files.list(VECTORS_DIR)) {
            return files.filter(p -> p.toString().endsWith(".json")).sorted().toList();
        }
    }

    private static Vector load(Path file) throws IOException {
        JsonNode root = MAPPER.readTree(file.toFile());
        List<Op> ops = new ArrayList<>();
        for (JsonNode opNode : root.get("ops")) {
            ops.add(OpJson.fromJson(opNode.toString()));
        }
        return new Vector(root.get("name").asText(), ops, root.get("expectedText").asText());
    }

    private static String run(List<Op> ops) {
        Replica r = new Replica("test-runner");
        ops.forEach(r::apply);
        assertThat(r.pendingCount()).as("pending ops left").isZero();
        return r.text();
    }

    @Test
    void atLeastFiveVectorsExist() throws IOException {
        assertThat(vectorFiles()).hasSizeGreaterThanOrEqualTo(5);
    }

    @TestFactory
    Stream<DynamicTest> everyVectorGivesExpectedText() throws IOException {
        return vectorFiles().stream().map(file -> DynamicTest.dynamicTest(file.getFileName().toString(), () -> {
            Vector v = load(file);

            assertThat(run(v.ops())).as(v.name() + " in order").isEqualTo(v.expectedText());

            List<Op> reversed = new ArrayList<>(v.ops());
            Collections.reverse(reversed);
            assertThat(run(reversed)).as(v.name() + " reversed").isEqualTo(v.expectedText());

            List<Op> twice = new ArrayList<>();
            v.ops().forEach(op -> { twice.add(op); twice.add(op); });
            assertThat(run(twice)).as(v.name() + " duplicated").isEqualTo(v.expectedText());
        }));
    }
}
