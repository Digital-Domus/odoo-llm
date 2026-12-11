/** @odoo-module **/

import { _t } from "@web/core/l10n/translation";
import { Component, useRef, useState } from "@odoo/owl";
import { Composer } from "@mail/core/common/composer";
import { LLMThreadHeader } from "../llm_thread_header/llm_thread_header";
import { Thread } from "@mail/core/common/thread";
import { ConfirmationDialog } from "@web/core/confirmation_dialog/confirmation_dialog";
import { sprintf } from "@web/core/utils/strings";
import { user } from "@web/core/user";
import { useService } from "@web/core/utils/hooks";

/**
 * LLM Chat Container - Main container for LLM chat UI
 * Uses existing mail Thread and Composer components with LLM patches
 */
export class LLMChatContainer extends Component {
  static components = { Thread, Composer, LLMThreadHeader };
  static template = "llm_thread.LLMChatContainer";
  static props = {
    recordModel: { type: String, optional: true },
    recordId: { type: Number, optional: true },
  };

  setup() {
    this.llmStore = useState(useService("llm.store"));
    this.mailStore = useState(useService("mail.store"));
    this.action = useService("action");
    this.ui = useState(useService("ui")); // Wrap with useState to make it reactive
    this.orm = useService("orm");
    this.dialog = useService("dialog");
    this.notification = useService("notification");
    this.user = user;

    // Reference to the scrollable thread container for proper jump-to-present behavior
    this.threadScrollableRef = useRef("threadScrollable");

    // Sidebar state
    this.state = useState({
      // Desktop: collapse/expand state (default collapsed in chatter mode)
      isSidebarCollapsed: Boolean(
        this.props.recordModel && this.props.recordId
      ),
      // Mobile: slide-in modal visibility
      isMobileSidebarVisible: false,
      // Whether the sidebar is showing archived threads instead of active ones
      showArchived: false,
    });

    // No need for local thread tracking - use mail.store.discuss.thread
  }

  /**
   * Whether the current user has LLM Manager rights (can delete threads)
   */
  get isLLMManager() {
    return this.user.hasGroup("llm.group_llm_manager");
  }

  /**
   * Check if should use mobile layout:
   * - On actual mobile devices (window < 768px)
   * - In chatter positioned on the side (narrow panel)
   *
   * Note: Chatter below form is full-width, so uses desktop layout
   */
  get isSmall() {
    const isActuallySmall = this.ui.isSmall;
    const isChatterAside = this.env.inChatter?.aside ?? false;
    const shouldUseMobileLayout = isActuallySmall || isChatterAside;
    return shouldUseMobileLayout;
  }

  /**
   * Get the active thread from standard mail.store.discuss
   */
  get activeThread() {
    const thread = this.mailStore.discuss?.thread;
    return thread;
  }

  /**
   * Check if we have an active LLM thread
   */
  get hasActiveThread() {
    return this.activeThread?.model === "llm.thread";
  }

  /**
   * Get composer for the active thread
   */
  get threadComposer() {
    return this.activeThread?.composer;
  }

  /**
   * Check if this thread is currently streaming
   */
  get isStreaming() {
    return this.llmStore.getStreamingStatus();
  }

  /**
   * Get filtered thread list based on context
   * - In chatter mode (recordModel + recordId provided): show only threads for current record
   * - In standalone mode: show all user's threads
   * - Archived view (state.showArchived): show only archived (active=false) threads
   * @returns {Array} Filtered thread list
   */
  get filteredThreadList() {
    const allThreads = this.llmStore.llmThreadList;

    // Only show active threads, or only archived ones when in archived view
    const activeFiltered = allThreads.filter((thread) =>
      this.state.showArchived ? thread.active === false : thread.active !== false
    );

    // If in chatter mode (record context provided), filter by record
    if (this.props.recordModel && this.props.recordId) {
      return activeFiltered.filter(
        (thread) =>
          thread.res_model === this.props.recordModel &&
          thread.res_id === this.props.recordId
      );
    }

    // Standalone mode - show all threads
    return activeFiltered;
  }

  /**
   * Select thread - delegates to LLM store service
   * On mobile, closes the sidebar after selection
   * @param {Number} threadId - Thread ID to select
   */
  async selectThread(threadId) {
    await this.llmStore.selectThread(threadId);
    // Close mobile sidebar after selecting thread
    if (this.ui.isSmall) {
      this.closeMobileSidebar();
    }
  }

  /**
   * Check if a thread is currently streaming
   * @param {Number} threadId - Thread ID to check
   * @returns {Boolean} True if thread is streaming
   */
  isStreamingThread(threadId) {
    return this.llmStore.isStreamingThread(threadId);
  }

  /**
   * Format date for display
   * @param {String} dateString - Date string to format
   * @returns {String} Formatted date string
   */
  formatDate(dateString) {
    if (!dateString) return "";
    const date = new Date(dateString);
    const now = new Date();
    const diffMs = now - date;
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    if (diffHours < 1) {
      return _t("Just now");
    } else if (diffHours < 24) {
      return _t("%sh ago", diffHours);
    } else if (diffDays < 7) {
      return _t("%sd ago", diffDays);
    }
    return date.toLocaleDateString();
  }

  /**
   * Create new thread - delegates to llm store service
   * Passes record context if available (e.g., from chatter)
   */
  async createNewThread() {
    await this.llmStore.createNewThread({
      recordModel: this.props.recordModel,
      recordId: this.props.recordId,
    });
  }

  /**
   * Toggle sidebar collapse/expand state (desktop only)
   */
  toggleSidebar() {
    this.state.isSidebarCollapsed = !this.state.isSidebarCollapsed;
  }

  /**
   * Open mobile sidebar (slide in from left)
   */
  openMobileSidebar() {
    this.state.isMobileSidebarVisible = true;
  }

  /**
   * Close mobile sidebar (slide out to left)
   */
  closeMobileSidebar() {
    this.state.isMobileSidebarVisible = false;
  }

  /**
   * Handle backdrop click - closes mobile sidebar
   */
  onBackdropClick() {
    this.closeMobileSidebar();
  }

  /**
   * Reload the thread list from the server (init_messaging)
   */
  async reloadThreads() {
    await this.mailStore.fetchData({ init_messaging: {} });
  }

  /**
   * Toggle between active and archived conversations view
   */
  async toggleShowArchived() {
    this.state.showArchived = !this.state.showArchived;
    await this.reloadThreads();
  }

  /**
   * Set the active flag on a thread, then reload the list.
   * Clears the active thread if it is being moved out of the current view.
   * @param {Number} threadId - ID of the thread to update
   * @param {Boolean} active - New value for the active flag
   */
  async setThreadActive(threadId, active) {
    await this.orm.write("llm.thread", [threadId], { active: active });
    const willBeVisible =
      (this.state.showArchived && !active) || (!this.state.showArchived && active);
    const isCurrent = this.activeThread && this.activeThread.id === threadId;
    if (isCurrent && !willBeVisible) {
      if (this.llmStore.isStreamingThread(threadId)) {
        this.llmStore.stopStreaming(threadId);
      }
      this.mailStore.discuss.update({ thread: null });
    }
    await this.reloadThreads();
  }

  /**
   * Archive a thread (sets active=false)
   * @param {Object} thread - Thread record from the list
   */
  async archiveThread(thread) {
    try {
      await this.setThreadActive(thread.id, false);
      this.notification.add(_t("Conversation archived"), { type: "success" });
    } catch (error) {
      console.error("Error archiving thread:", error);
      this.notification.add(_t("Failed to archive conversation"), {
        type: "danger",
      });
    }
  }

  /**
   * Unarchive a thread (sets active=true)
   * @param {Object} thread - Thread record from the list
   */
  async unarchiveThread(thread) {
    try {
      await this.setThreadActive(thread.id, true);
      this.notification.add(_t("Conversation restored"), { type: "success" });
    } catch (error) {
      console.error("Error unarchiving thread:", error);
      this.notification.add(_t("Failed to restore conversation"), {
        type: "danger",
      });
    }
  }

  /**
   * Delete a thread permanently (LLM managers only), with confirmation
   * @param {Object} thread - Thread record from the list
   */
  async deleteThread(thread) {
    const confirmed = await new Promise((resolve) => {
      this.dialog.add(
        ConfirmationDialog,
        {
          title: _t("Delete Conversation"),
          body: sprintf(
            _t('Delete "%s"? This cannot be undone.'),
            thread.name
          ),
          confirm: () => resolve(true),
          cancel: () => resolve(false),
        },
        { onClose: () => resolve(false) }
      );
    });

    if (!confirmed) {
      return;
    }

    try {
      await this.orm.call("llm.thread", "unlink", [[thread.id]]);
      this.notification.add(_t("Conversation deleted"), { type: "success" });
      if (this.activeThread && this.activeThread.id === thread.id) {
        if (this.llmStore.isStreamingThread(thread.id)) {
          this.llmStore.stopStreaming(thread.id);
        }
        this.mailStore.discuss.update({ thread: null });
      }
      await this.reloadThreads();
    } catch (error) {
      console.error("Error deleting thread:", error);
      this.notification.add(_t("Failed to delete conversation"), {
        type: "danger",
      });
    }
  }

  /**
   * Open thread settings form view (following 16.0 pattern)
   * Opens llm.thread form in dialog for editing all settings
   */
  async openThreadSettings() {
    if (!this.activeThread) {
      console.warn("[LLMChatContainer] No active thread to open settings for");
      return;
    }

    await this.action.doAction(
      {
        type: "ir.actions.act_window",
        res_model: "llm.thread",
        res_id: this.activeThread.id,
        views: [[false, "form"]],
        target: "new",
        context: { form_view_initial_mode: "edit" },
      },
      {
        onClose: async () => {
          // Refresh thread data after closing form
          await this.activeThread.fetchData([
            "name",
            "provider_id",
            "model_id",
            "tool_ids",
            "assistant_id",
          ]);
        },
      }
    );
  }
}

// Accept any props (like updateActionState)
LLMChatContainer.props = {
  "*": true,
};
