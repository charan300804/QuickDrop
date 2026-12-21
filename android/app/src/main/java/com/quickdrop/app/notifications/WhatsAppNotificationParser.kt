package com.quickdrop.app.notifications

import java.security.MessageDigest

/** One message extracted from a WhatsApp notification. */
data class ParsedMessage(
    val conversationLabel: String,
    val senderLabel: String,
    val senderIdentity: String?,
    val text: String?,
    val isGroup: Boolean,
    val timestamp: Long,
)

/** Raw notification fields, decoupled from Android types so the logic is unit-testable on the JVM. */
data class RawNotification(
    val packageName: String,
    val isGroupSummary: Boolean,
    val title: String?,
    val conversationTitle: String?,
    val text: String?,
    val isGroupConversation: Boolean,
    val postTime: Long,
    /** MessagingStyle messages: (senderName, senderKey/uri, text, timestamp). */
    val messages: List<RawMessage>,
)

/** [fromSelf]: a MessagingStyle message written by the phone's owner (for example a reply sent from QuickDrop). */
data class RawMessage(
    val sender: String?,
    val senderKey: String?,
    val text: String?,
    val timestamp: Long,
    val fromSelf: Boolean = false,
)

sealed class RuleDecision {
    /** [ruleId] is the matching include rule, or null when capturing every chat. */
    data class Capture(val ruleId: String?) : RuleDecision()
    object Skip : RuleDecision()
}

/** The parts of a Notification.Action needed to recognise WhatsApp's Reply action. */
data class ActionInfo(
    val title: String?,
    val semanticAction: Int,
    val hasFreeFormInput: Boolean,
)

object WhatsAppNotificationParser {
    val WHATSAPP_PACKAGES = setOf("com.whatsapp", "com.whatsapp.w4b")

    // Summary/system notifications that are not individual messages.
    private val SUMMARY_PATTERNS = listOf(
        Regex("^\\d+ new messages?$", RegexOption.IGNORE_CASE),
        Regex("^\\d+ messages? from \\d+ chats?$", RegexOption.IGNORE_CASE),
        Regex("^Checking for new messages$", RegexOption.IGNORE_CASE),
        Regex("^WhatsApp Web is currently active$", RegexOption.IGNORE_CASE),
    )
    private val TITLE_COUNT_SUFFIX = Regex("\\s*\\(\\d+ messages?\\)$", RegexOption.IGNORE_CASE)
    private val GROUP_TITLE = Regex("^(.+?)(?:\\s*\\(\\d+ messages?\\))?:\\s*(.+)$")

    fun isWhatsApp(pkg: String) = pkg in WHATSAPP_PACKAGES

    /** Extract messages, or an empty list if the notification is not a message from WhatsApp. */
    fun parse(n: RawNotification): List<ParsedMessage> {
        if (!isWhatsApp(n.packageName) || n.isGroupSummary) return emptyList()
        val title = n.title?.trim().orEmpty()
        if (title.isEmpty() || title.equals("WhatsApp", ignoreCase = true)) return emptyList()

        val conversation = (n.conversationTitle?.trim()?.takeIf { it.isNotEmpty() }
            ?: groupFromTitle(title)?.first
            ?: title).replace(TITLE_COUNT_SUFFIX, "").trim()
        val isGroup = n.isGroupConversation || n.conversationTitle != null || groupFromTitle(title) != null

        if (n.messages.isNotEmpty()) {
            // The owner's own messages (e.g. replies sent from QuickDrop) are not incoming previews.
            return n.messages.filter { !it.text.isNullOrBlank() && !it.fromSelf }.map { m ->
                ParsedMessage(
                    conversationLabel = conversation,
                    senderLabel = m.sender?.trim()?.takeIf { it.isNotEmpty() } ?: conversation,
                    senderIdentity = m.senderKey,
                    text = m.text?.trim(),
                    isGroup = isGroup,
                    timestamp = if (m.timestamp > 0) m.timestamp else n.postTime,
                )
            }
        }
        val text = n.text?.trim()
        if (text.isNullOrEmpty() || SUMMARY_PATTERNS.any { it.matches(text) }) return emptyList()
        val sender = groupFromTitle(title)?.second ?: conversation
        return listOf(ParsedMessage(conversation, sender, null, text, isGroup, n.postTime))
    }

    /** "Family Group: Alice" style titles used by older WhatsApp versions for group messages. */
    private fun groupFromTitle(title: String): Pair<String, String>? {
        val m = GROUP_TITLE.matchEntire(title) ?: return null
        return m.groupValues[1].trim() to m.groupValues[2].trim()
    }

    /**
     * "all" mode: every chat is captured unless an enabled exclude rule matches it.
     * "selected" mode: only chats with an enabled include rule are captured.
     */
    fun decide(label: String, rules: List<SyncRule>, captureMode: String = "selected"): RuleDecision {
        val rule = rules.firstOrNull { it.label.equals(label, ignoreCase = false) }
            ?: rules.firstOrNull { it.label.equals(label, ignoreCase = true) }
        if (captureMode == "all") {
            if (rule != null && rule.enabled && rule.mode == "exclude") return RuleDecision.Skip
            return RuleDecision.Capture(rule?.takeIf { it.enabled && it.mode == "include" }?.id)
        }
        if (rule == null || !rule.enabled || rule.mode != "include") return RuleDecision.Skip
        return RuleDecision.Capture(rule.id)
    }

    /**
     * Index of the notification's Reply action: the one Android marks as a reply
     * (Notification.Action.SEMANTIC_ACTION_REPLY) with a free-text input, or failing that one titled
     * "Reply" with a free-text input. Null if the notification offers no way to reply.
     */
    fun pickReplyAction(actions: List<ActionInfo>): Int? {
        val withInput = actions.withIndex().filter { it.value.hasFreeFormInput }
        return (withInput.firstOrNull { it.value.semanticAction == SEMANTIC_ACTION_REPLY }
            ?: withInput.firstOrNull { it.value.title?.contains("reply", ignoreCase = true) == true }
            ?: withInput.singleOrNull())?.index
    }

    const val SEMANTIC_ACTION_REPLY = 1

    /** Stable de-duplication key: the same message re-posted in an updated notification maps to the same key. */
    fun dedupeKey(m: ParsedMessage): String {
        val raw = "${m.conversationLabel}|${m.senderLabel}|${m.timestamp}|${m.text ?: ""}"
        val digest = MessageDigest.getInstance("SHA-256").digest(raw.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }
}
