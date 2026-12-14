package com.quickdrop.app

import com.quickdrop.app.notifications.RawMessage
import com.quickdrop.app.notifications.RawNotification
import com.quickdrop.app.notifications.RuleDecision
import com.quickdrop.app.notifications.SyncRule
import com.quickdrop.app.notifications.WhatsAppNotificationParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WhatsAppNotificationParserTest {
    private fun raw(
        pkg: String = "com.whatsapp",
        title: String? = "Alice",
        conv: String? = null,
        text: String? = "Hello",
        summary: Boolean = false,
        messages: List<RawMessage> = emptyList(),
    ) = RawNotification(pkg, summary, title, conv, text, conv != null, 1_000L, messages)

    @Test fun ignoresOtherApps() {
        assertTrue(WhatsAppNotificationParser.parse(raw(pkg = "com.google.android.gm")).isEmpty())
    }

    @Test fun ignoresGroupSummaries() {
        assertTrue(WhatsAppNotificationParser.parse(raw(summary = true)).isEmpty())
        assertTrue(WhatsAppNotificationParser.parse(raw(title = "WhatsApp", text = "5 messages from 2 chats")).isEmpty())
        assertTrue(WhatsAppNotificationParser.parse(raw(text = "3 new messages")).isEmpty())
    }

    @Test fun parsesDirectMessage() {
        val m = WhatsAppNotificationParser.parse(raw()).single()
        assertEquals("Alice", m.conversationLabel)
        assertEquals("Alice", m.senderLabel)
        assertEquals("Hello", m.text)
    }

    @Test fun parsesMessagingStyleGroup() {
        val msgs = listOf(RawMessage("Bob", "key-bob", "Hi all", 500L), RawMessage("Carol", null, "Hey", 600L))
        val out = WhatsAppNotificationParser.parse(raw(title = "Family", conv = "Family", messages = msgs))
        assertEquals(2, out.size)
        assertEquals("Family", out[0].conversationLabel)
        assertEquals("Bob", out[0].senderLabel)
        assertEquals("key-bob", out[0].senderIdentity)
        assertTrue(out[0].isGroup)
    }

    @Test fun stripsMessageCountFromTitle() {
        val m = WhatsAppNotificationParser.parse(raw(title = "Alice (2 messages)")).single()
        assertEquals("Alice", m.conversationLabel)
    }

    @Test fun onlyIncludedEnabledRulesCapture() {
        val rules = listOf(
            SyncRule("1", "Alice", "include", true),
            SyncRule("2", "Bob", "exclude", true),
            SyncRule("3", "Carol", "include", false),
        )
        assertEquals(RuleDecision.Capture("1"), WhatsAppNotificationParser.decide("Alice", rules))
        assertEquals(RuleDecision.Skip, WhatsAppNotificationParser.decide("Bob", rules))
        assertEquals(RuleDecision.Skip, WhatsAppNotificationParser.decide("Carol", rules))
        assertEquals(RuleDecision.Skip, WhatsAppNotificationParser.decide("Stranger", rules))
    }

    @Test fun dedupeKeyIsStableAndSpecific() {
        val a = WhatsAppNotificationParser.parse(raw()).single()
        val b = WhatsAppNotificationParser.parse(raw()).single()
        val c = WhatsAppNotificationParser.parse(raw(text = "Different")).single()
        assertEquals(WhatsAppNotificationParser.dedupeKey(a), WhatsAppNotificationParser.dedupeKey(b))
        assertNotEquals(WhatsAppNotificationParser.dedupeKey(a), WhatsAppNotificationParser.dedupeKey(c))
        assertEquals(64, WhatsAppNotificationParser.dedupeKey(a).length)
    }
}
