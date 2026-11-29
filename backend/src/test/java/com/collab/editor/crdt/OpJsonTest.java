package com.collab.editor.crdt;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;

class OpJsonTest {

    @Test
    void insertHasExpectedJsonFormat() {
        Op op = new Insert(new CharId(2, "A"), new CharId(1, "A"), 'b');
        assertThat(OpJson.toJson(op))
                .isEqualTo("{\"type\":\"insert\",\"id\":{\"counter\":2,\"siteId\":\"A\"},"
                        + "\"afterId\":{\"counter\":1,\"siteId\":\"A\"},\"ch\":\"b\"}");
    }

    @Test
    void deleteHasExpectedJsonFormat() {
        Op op = new Delete(new CharId(2, "A"));
        assertThat(OpJson.toJson(op))
                .isEqualTo("{\"type\":\"delete\",\"targetId\":{\"counter\":2,\"siteId\":\"A\"}}");
    }

    @Test
    void headIsCounterZeroAndEmptySiteId() {
        Op op = new Insert(new CharId(1, "A"), CharId.HEAD, 'x');
        assertThat(OpJson.toJson(op)).contains("\"afterId\":{\"counter\":0,\"siteId\":\"\"}");
    }

    @Test
    void roundTrip() {
        Op insert = new Insert(new CharId(7, "site-1"), CharId.HEAD, 'é');
        Op delete = new Delete(new CharId(7, "site-1"));
        assertThat(OpJson.fromJson(OpJson.toJson(insert))).isEqualTo(insert);
        assertThat(OpJson.fromJson(OpJson.toJson(delete))).isEqualTo(delete);
    }

    @Test
    void fieldOrderInInputDoesNotMatter() {
        Op op = OpJson.fromJson(
                "{\"ch\":\"z\",\"afterId\":{\"siteId\":\"\",\"counter\":0},"
                        + "\"id\":{\"siteId\":\"B\",\"counter\":4},\"type\":\"insert\"}");
        assertThat(op).isEqualTo(new Insert(new CharId(4, "B"), CharId.HEAD, 'z'));
    }

    @Test
    void invalidJsonIsRejected() {
        assertThatThrownBy(() -> OpJson.fromJson("{\"type\":\"rename\"}"))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
