package com.collab.editor.crdt;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class CharIdTest {

    @Test
    void biggerCounterWins() {
        assertThat(new CharId(2, "A")).isGreaterThan(new CharId(1, "Z"));
    }

    @Test
    void sameCounterComparesSiteId() {
        assertThat(new CharId(1, "B")).isGreaterThan(new CharId(1, "A"));
    }

    @Test
    void equalWhenCounterAndSiteIdEqual() {
        assertThat(new CharId(3, "A")).isEqualByComparingTo(new CharId(3, "A"));
        assertThat(new CharId(3, "A")).isEqualTo(new CharId(3, "A"));
    }

    @Test
    void headIsSmallerThanEveryRealId() {
        assertThat(CharId.HEAD).isLessThan(new CharId(1, ""));
        assertThat(CharId.HEAD).isLessThan(new CharId(1, "A"));
        assertThat(CharId.HEAD.isHead()).isTrue();
    }
}
