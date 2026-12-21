package com.quickdrop.app

import com.quickdrop.app.notifications.ActionInfo
import com.quickdrop.app.notifications.RawMessage
import com.quickdrop.app.notifications.RawNotification
import com.quickdrop.app.notifications.RuleDecision
import com.quickdrop.app.notifications.SyncRule
import com.quickdrop.app.notifications.WhatsAppNotificationParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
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

    @Test fun allModeCapturesEveryChatExceptExcluded() {
        val rules = listOf(
            SyncRule("1", "Alice", "include", true),
            SyncRule("2", "Bob", "exclude", true),
            SyncRule("3", "Carol", "exclude", false),
        )
        assertEquals(RuleDecision.Capture("1"), WhatsAppNotificationParser.decide("Alice", rules, "all"))
        assertEquals(RuleDecision.Skip, WhatsAppNotificationParser.decide("Bob", rules, "all"))
        assertEquals(RuleDecision.Capture(null), WhatsAppNotificationParser.decide("Carol", rules, "all")) // disabled exclusion
        assertEquals(RuleDecision.Capture(null), WhatsAppNotificationParser.decide("Stranger", rules, "all"))
        assertEquals(RuleDecision.Skip, WhatsAppNotificationParser.decide("Stranger", rules, "selected"))
    }

    @Test fun skipsOwnMessagesInMessagingStyle() {
        val msgs = listOf(
            RawMessage("Alice", "key-a", "Are you coming?", 500L),
            RawMessage(null, null, "Yes, on my way", 600L, fromSelf = true),
        )
        val out = WhatsAppNotificationParser.parse(raw(messages = msgs))
        assertEquals(listOf("Are you coming?"), out.map { it.text })
    }

    @Test fun picksTheReplyAction() {
        val markRead = ActionInfo("Mark as read", 2, false)
        val reply = ActionInfo("Reply", WhatsAppNotificationParser.SEMANTIC_ACTION_REPLY, true)
        assertEquals(1, WhatsAppNotificationParser.pickReplyAction(listOf(markRead, reply)))
        // Localised title, recognised by its semantic action.
        val antworten = ActionInfo("Antworten", WhatsAppNotificationParser.SEMANTIC_ACTION_REPLY, true)
        assertEquals(0, WhatsAppNotificationParser.pickReplyAction(listOf(antworten, markRead)))
        // Older apps without semantic actions: by title.
        val other = ActionInfo("Note", 0, true)
        assertEquals(1, WhatsAppNotificationParser.pickReplyAction(listOf(other, ActionInfo("Reply", 0, true))))
        // A Reply-titled action without a text input cannot carry the message.
        assertNull(WhatsAppNotificationParser.pickReplyAction(listOf(markRead, ActionInfo("Reply", 1, false))))
        assertNull(WhatsAppNotificationParser.pickReplyAction(emptyList()))
    }
}
