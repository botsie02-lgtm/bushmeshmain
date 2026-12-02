import React, {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {
  Alert, BackHandler, findNodeHandle, FlatList, Keyboard, KeyboardAvoidingView, Modal, Pressable, ScrollView, NativeScrollEvent, NativeSyntheticEvent,
  Platform, StyleSheet, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import {colors} from '../../theme/colors';
import {useRadioImeLayout} from './useRadioImeLayout';
import {radioMessageClipboard} from '../../native/SensitiveClipboard';
import {DictationButton, DictationFeedback, DictationRecordingControls, useDictation} from '../../speech/VoiceComposerControls';
import {nativeSpeech} from '../../native/NativeSpeech';
import {applicationVoice, type RadioSpeechDestination} from '../../speech/applicationVoice';
import {QuickMessageEditor} from '../../radio/chatManagement/QuickMessageEditor';
import {ChatAvatar} from '../../radio/chatManagement/ChatAvatar';
import type {ChatPersonalisation} from '../../radio/chatManagement/chatPreferences';
import type {BushMeshChannelMessage} from '../../state/BushMeshContext';
import {
  deliveryText, type RadioConversationScope, type ScopedMessage,
  validateCarrierText,
} from './messengerModel';

export type RadioChatRoomProps = {
  scope: RadioConversationScope;
  voiceDestination?: RadioSpeechDestination;
  onToggleAutoRead?:()=>void;
  autoRead?:boolean;
  initialSearch?: boolean;
  visible?: boolean;
  onKeyboardVisibilityChange?: (visible: boolean) => void;
  onKeyboardRequest?: (requested: boolean) => void;
  firstUnreadId?: string;
  quickMessages?: readonly string[];
  onSaveQuickMessages?: (values: string[]) => Promise<void>;
  observedCount?: number;
  onReviewObserved?: () => void;
  starredIds?: readonly string[];
  pinnedIds?: readonly string[];
  onMessagePreference?: (id: string, kind: 'starredIds' | 'pinnedIds') => void;
  onForwardMessage?: (message: BushMeshChannelMessage) => void;
  messages: readonly ScopedMessage[];
  connected: boolean;
  canSubmit: boolean;
  reason: string;
  draft: string;
  isSubmitting: boolean;
  notice: string | null;
  onDraft: (text: string) => void;
  onSend: () => void;
  onBack: () => void;
  onOpenSettings?: (scope: RadioConversationScope) => void;
  onOpenApplicationSettings?: () => void;
  onOpenMenu?: (scope: RadioConversationScope) => void;
  personalisation?: ChatPersonalisation;
  displayName?: string;
  persistentPin?: boolean;
  pinned: boolean;
  onTogglePinned: () => void;
};

function dateLabel(createdAt: string): string {
  const parsed = Date.parse(createdAt);
  return Number.isFinite(parsed)
    ? new Date(parsed).toLocaleDateString(undefined, {
      weekday: 'short', month: 'short', day: 'numeric',
    }) : 'Time unknown';
}
function timeLabel(createdAt: string): string {
  const parsed = Date.parse(createdAt);
  return Number.isFinite(parsed)
    ? new Date(parsed).toLocaleTimeString(undefined, {
      hour: 'numeric', minute: '2-digit',
    }) : 'Time unknown';
}

function Bubble({entry}: {entry: ScopedMessage}) {
  const message: BushMeshChannelMessage = entry.message;
  const outgoing = message.direction === 'sent';
  return (
    <View style={[styles.bubbleWrap, outgoing && styles.outgoingWrap]}>
      <View style={[styles.bubble, outgoing ? styles.outgoingBubble : styles.incomingBubble]}>
        {!outgoing ? <Text style={styles.sender}>
          {entry.provenance === 'local-observation' ? 'Locally associated · sender unverified' : 'Channel message · sender unavailable'}
        </Text> : null}
        <Text selectable style={[styles.message, outgoing && styles.outgoingMessage]}>
          {message.text}
        </Text>
        <View style={styles.bubbleFooter}>
          <Text style={[styles.time, outgoing && styles.outgoingTime]}>
            {timeLabel(message.createdAt)}
          </Text>
        </View>
        {outgoing ? <Text style={[
          styles.delivery,
          message.status === 'failed' && styles.failed,
        ]}>{deliveryText(message)}</Text> : null}
        {message.submissionFailure ? (
          <Text style={[styles.delivery, styles.failed]}>
            {message.submissionFailure.reason === 'timeout'
              ? 'Acceptance unknown. Do not retry without checking radio history.'
              : 'Submission failed; peer delivery is not verified.'}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

/** Chat is a UI projection only. It never changes the transport carrier,
 * the operational convoy, secure membership, or Bluetooth owner. */
export function RadioChatRoom({
  scope, voiceDestination, onToggleAutoRead, autoRead, messages, connected, canSubmit, reason, draft, isSubmitting,
  notice, onDraft, onSend, onBack, onOpenSettings, onOpenApplicationSettings, onOpenMenu, pinned,
  onTogglePinned, personalisation, displayName, persistentPin, visible = true,
  starredIds, pinnedIds, onMessagePreference, quickMessages, onSaveQuickMessages, observedCount = 0, onReviewObserved, initialSearch = false, firstUnreadId, onForwardMessage, onKeyboardVisibilityChange, onKeyboardRequest,
}: RadioChatRoomProps): React.JSX.Element {
  const inputRef = useRef<TextInput>(null);
  const {viewRef, onLayout, keyboardOpen, overlap, accessoryMaxHeight, inputMaxHeight, reopenFocusedInput} = useRadioImeLayout(visible);
  useLayoutEffect(() => {onKeyboardVisibilityChange?.(keyboardOpen);}, [keyboardOpen, onKeyboardVisibilityChange]);
  useLayoutEffect(() => () => onKeyboardVisibilityChange?.(false), [onKeyboardVisibilityChange]);
  useLayoutEffect(() => {
    if (!visible) {
      onKeyboardRequest?.(false);
      if (inputRef.current?.isFocused()) inputRef.current.blur();
    }
  }, [visible, onKeyboardRequest]);
  useLayoutEffect(() => () => onKeyboardRequest?.(false), [onKeyboardRequest]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [actionId, setActionId] = useState<string | null>(null);
  const [replyId, setReplyId] = useState<string | null>(null);
  const actionMessage = messages.find(m => m.message.id === actionId)?.message;
  const replyMessage = messages.find(m => m.message.id === replyId)?.message;
  useEffect(() => {setActionId(null); setReplyId(null);}, [scope.radioId, scope.channelGeneration, scope.channelIndex]);
  useEffect(() => {if (!draft && !isSubmitting) setReplyId(null);}, [draft, isSubmitting]);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [pageSize, setPageSize] = useState(100);
  const [searching, setSearching] = useState(initialSearch);
  const [messageFilter, setMessageFilter] = useState<'all' | 'starred' | 'pinned'>('all');
  const [quickOpen, setQuickOpen] = useState(false);
  const [editingQuick, setEditingQuick] = useState(false);
  const templates = quickMessages ?? ['Ready to go.', 'All clear.', 'Stopping shortly.', 'Need assistance.', 'Vehicle issue.', 'Radio check.', 'Regroup ahead.', 'Convoy accounted for.'];
  useEffect(() => {
    if (!visible) {setMenuOpen(false); setQuickOpen(false); setEditingQuick(false); setActionId(null); return;}
    if (!menuOpen && !searching) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {setMenuOpen(false); setSearching(false); setQuery(''); return true;});
    return () => sub.remove();
  }, [visible, menuOpen, searching]);
  const listRef = useRef<FlatList<ScopedMessage>>(null);
  const nearBottom = useRef(true);
  const descending = useMemo(() => [...messages].filter(m => m.message.text.toLowerCase().includes(query.toLowerCase()) &&
    (messageFilter === 'all' || (messageFilter === 'starred' ? starredIds : pinnedIds)?.includes(m.message.id))).reverse(), [messages, query, messageFilter, starredIds, pinnedIds]);
  const page = useMemo(() => descending.slice(0, pageSize), [descending, pageSize]);
  useEffect(() => {setPageSize(100);}, [scope.radioId, scope.channelGeneration, query, messageFilter]);
  const unreadIndex = descending.findIndex(m => m.message.id === firstUnreadId);
  const [jumpUnread, setJumpUnread] = useState(false);
  useEffect(() => {
    if (!jumpUnread || unreadIndex < 0 || unreadIndex >= page.length) return;
    nearBottom.current = false;
    listRef.current?.scrollToIndex({index: unreadIndex, animated: true, viewPosition: 0.5});
    setJumpUnread(false);
  }, [jumpUnread, unreadIndex, page.length]);
  const dictation = useDictation(voiceDestination, visible && !menuOpen && !actionId && !editingQuick && !detailsOpen, isSubmitting);
  const validation = validateCarrierText(draft);
  const sendEnabled = canSubmit && validation.valid && !isSubmitting && !dictation.active;
  useEffect(() => {
    const key = voiceDestination?.key;
    if (!key) return;
    if (!visible) applicationVoice.cancelDestination(key).catch(() => undefined);
    return () => {applicationVoice.cancelDestination(key).catch(() => undefined);};
  }, [voiceDestination?.key, visible]);

  const onListScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    // In an inverted FlatList, offset 0 is the newest (bottom) position.
    nearBottom.current = event.nativeEvent.contentOffset.y < 70;
  };

  return (
    <View ref={viewRef} testID="radio-ime-room" collapsable={false} onLayout={onLayout} style={styles.root}>
    <KeyboardAvoidingView testID="radio-ime-layout" style={[styles.root, Platform.OS === 'android' && {paddingBottom: overlap}]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View testID="radio-ime-header" style={styles.header}>
        <TouchableOpacity accessibilityRole="button"
          accessibilityLabel="Back to chats"
          onPress={onBack} style={styles.backButton}>
          <Text style={styles.backIcon}>‹</Text>
        </TouchableOpacity>
        {personalisation ? <ChatAvatar name={displayName || scope.channelName} {...personalisation}/> :
          <View style={styles.avatar}><Text style={styles.avatarText}>#</Text></View>}
        <View style={styles.headerCopy}>
          <Text style={styles.title} numberOfLines={1}>{displayName || scope.channelName}</Text>
          <Text style={[styles.subtitle, !connected && styles.offline]}>
            {connected ? (canSubmit ? 'Carrier ready · delivery unconfirmed' : 'Radio linked · unavailable')
              : 'Offline · read-only'}
          </Text>
        </View>
        {onOpenApplicationSettings && <TouchableOpacity accessibilityRole="button" accessibilityLabel="Voice and application settings" style={styles.more} onPress={() => {inputRef.current?.blur(); Keyboard.dismiss(); setMenuOpen(false); onOpenApplicationSettings();}}><Text style={styles.moreText}>⚙</Text></TouchableOpacity>}
        <TouchableOpacity accessibilityRole="button"
          accessibilityLabel="Chat room options"
          accessibilityState={{expanded: menuOpen}}
          onPress={() => {if (!menuOpen) Keyboard.dismiss(); setMenuOpen(v => !v); if (onOpenMenu) onOpenMenu(scope);}}
          style={styles.more}>
          <Text style={styles.moreText}>⋮</Text>
        </TouchableOpacity>
      </View>
      {menuOpen ? (
        <View style={styles.menu}>
          {onOpenApplicationSettings ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Application settings" style={styles.menuButton} onPress={() => {inputRef.current?.blur(); Keyboard.dismiss(); setMenuOpen(false); onOpenApplicationSettings();}}><Text style={styles.menuText}>Application settings · Voice & audio</Text></TouchableOpacity> : null}
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Chat settings"
            onPress={() => {
              setMenuOpen(false);
              if (onOpenSettings) onOpenSettings(scope);
              else setDetailsOpen(true);
            }} style={styles.menuButton}>
            <Text style={styles.menuText}>Chat details / settings</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button"
            accessibilityLabel={pinned ? 'Unpin chat' : 'Pin chat'}
            onPress={() => {onTogglePinned(); setMenuOpen(false);}}
            style={styles.menuButton}>
            <Text style={styles.menuText}>{pinned ? 'Unpin' : 'Pin'}{persistentPin ? ' chat' : ' for this session'}</Text>
          </TouchableOpacity>
          {voiceDestination&&<><TouchableOpacity accessibilityRole="button" accessibilityLabel="Read latest message" style={styles.menuButton} onPress={()=>{setMenuOpen(false);const text=voiceDestination.latest();if(text)applicationVoice.readText(text,voiceDestination).catch(()=>undefined);}}><Text style={styles.menuText}>Read latest message</Text></TouchableOpacity><TouchableOpacity accessibilityRole="button" accessibilityLabel="Stop ordinary speech" style={styles.menuButton} onPress={()=>{setMenuOpen(false);nativeSpeech.stopOrdinary().catch(()=>undefined);}}><Text style={styles.menuText}>Stop read-aloud</Text></TouchableOpacity><TouchableOpacity accessibilityRole="button" accessibilityLabel="Read unread messages" style={styles.menuButton} onPress={()=>{setMenuOpen(false);applicationVoice.readSelection('unread',voiceDestination).catch(()=>undefined);}}><Text style={styles.menuText}>Read unread messages</Text></TouchableOpacity><TouchableOpacity accessibilityRole="button" accessibilityLabel="Repeat spoken message" style={styles.menuButton} onPress={()=>{setMenuOpen(false);applicationVoice.readSelection('repeat',voiceDestination).catch(()=>undefined);}}><Text style={styles.menuText}>Repeat last readback</Text></TouchableOpacity></>}
          {onToggleAutoRead&&<TouchableOpacity accessibilityRole="button" accessibilityLabel="Toggle conversation auto-read" style={styles.menuButton} onPress={()=>{setMenuOpen(false);onToggleAutoRead();}}><Text style={styles.menuText}>{autoRead?'Mute conversation auto-read':'Enable conversation auto-read'}</Text></TouchableOpacity>}
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Search chat history" onPress={() => {setSearching(true); setMenuOpen(false);}} style={styles.menuButton}><Text style={styles.menuText}>Search messages</Text></TouchableOpacity>
          {onMessagePreference && <TouchableOpacity accessibilityRole="button" accessibilityLabel="Filter important messages" onPress={() => {setMessageFilter(v => v === 'all' ? 'starred' : v === 'starred' ? 'pinned' : 'all'); setMenuOpen(false);}} style={styles.menuButton}><Text style={styles.menuText}>Show {messageFilter === 'all' ? 'starred' : messageFilter === 'starred' ? 'pinned' : 'all'} messages</Text></TouchableOpacity>}
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close room options"
            onPress={() => setMenuOpen(false)} style={styles.menuButton}>
            <Text style={styles.menuText}>Close</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {detailsOpen ? <TouchableOpacity accessibilityRole="button"
        accessibilityLabel="Close chat details"
        onPress={() => setDetailsOpen(false)} style={styles.details}>
        <Text style={styles.detailsText}>
          MeshCore channel #{scope.channelIndex}. No authenticated member list or
          channel settings editor is connected. Use the existing carrier tools
          to manage channels; this screen never exposes a channel PSK.
        </Text>
      </TouchableOpacity> : null}
      {!connected || !canSubmit ? (
        <View style={styles.statusBar}>
          <Text style={styles.statusText}>{reason}</Text>
        </View>
      ) : null}
      {observedCount > 0 && onReviewObserved ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Review separate received records" onPress={onReviewObserved} style={styles.menuButton}><Text style={styles.statusText}>{observedCount} received records need origin verification · Review</Text></TouchableOpacity> : null}
      {searching ? <TextInput accessibilityLabel="Search chat messages" value={query} onChangeText={setQuery} placeholder="Search messages" placeholderTextColor={colors.textSecondary} style={styles.input}/> : null}
      <FlatList
        ref={listRef}
        testID="radio-ime-history"
        accessibilityLabel="Chat message history"
        style={styles.messages}
        contentContainerStyle={styles.messageContent}
        keyboardShouldPersistTaps="handled"
        inverted
        data={page}
        onEndReached={() => {if (pageSize < descending.length) setPageSize(current => current + 100);}}
        onEndReachedThreshold={0.4}
        keyExtractor={entry => entry.message.id}
        onScroll={onListScroll}
        onScrollToIndexFailed={({index, averageItemLength}) => listRef.current?.scrollToOffset({offset: index * averageItemLength, animated: true})}
        scrollEventThrottle={120}
        maintainVisibleContentPosition={{minIndexForVisible: 0}}
        onContentSizeChange={() => {
          if (nearBottom.current) {
            listRef.current?.scrollToOffset({offset: 0, animated: false});
          }
        }}
        renderItem={({item, index}) => {
          const older = descending[index + 1];
          const firstInDay = !older ||
            dateLabel(older.message.createdAt) !== dateLabel(item.message.createdAt);
          return (
            <View>
              <TouchableOpacity activeOpacity={1} accessibilityRole="button" accessibilityLabel="Message actions" onLongPress={() => setActionId(item.message.id)}><Bubble entry={item} />{starredIds?.includes(item.message.id) || pinnedIds?.includes(item.message.id) ? <Text style={styles.statusText}>{starredIds?.includes(item.message.id) ? '★ Starred ' : ''}{pinnedIds?.includes(item.message.id) ? '• Pinned' : ''}</Text> : null}</TouchableOpacity>
              {item.message.id === firstUnreadId ? <View style={styles.dateWrap}><Text accessibilityLabel="First unread message" style={[styles.dateText, {color: colors.accent}]}>Unread messages</Text></View> : null}
              {firstInDay ? (
                <View style={styles.dateWrap}>
                  <Text style={styles.dateText}>{dateLabel(item.message.createdAt)}</Text>
                </View>
              ) : null}
            </View>
          );
        }}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyIcon}>◌</Text>
            <Text style={styles.emptyTitle}>No attributed messages yet</Text>
            <Text style={styles.emptyBody}>
              Local submissions and supported local receive observations appear here.
              Unassociated messages remain protected in Radio History.
            </Text>
          </View>
        }
      />
      {visible && actionMessage ? <Modal transparent visible animationType="none" onRequestClose={() => setActionId(null)}>
        <View style={styles.actionOverlay}>
          <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="Dismiss message actions" onPress={() => setActionId(null)}/>
          <View accessibilityViewIsModal style={styles.actionSheet}>
            <Text numberOfLines={2} style={styles.title}>{actionMessage.text}</Text>
            {radioMessageClipboard.supported() ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Copy message" style={styles.menuButton} onPress={() => {setActionId(null); radioMessageClipboard.copy(actionMessage.text).catch(() => Alert.alert('Copy unavailable', 'The message was not copied.'));}}><Text style={styles.menuText}>Copy text</Text></TouchableOpacity> : null}
            {voiceDestination && <TouchableOpacity accessibilityRole="button" accessibilityLabel="Read message aloud" style={styles.menuButton} onPress={() => {setActionId(null); applicationVoice.readText(actionMessage.text,voiceDestination).catch(()=>undefined);}}><Text style={styles.menuText}>Read aloud</Text></TouchableOpacity>}
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Message details" style={styles.menuButton} onPress={() => {setActionId(null); Alert.alert('Message details', new Date(actionMessage.createdAt).toLocaleString() + '\n' + deliveryText(actionMessage) + '\nMeshCore channel ' + actionMessage.channelName + '\nLocal history only.');}}><Text style={styles.menuText}>Message details</Text></TouchableOpacity>
            {onMessagePreference ? <>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel={starredIds?.includes(actionMessage.id) ? 'Unstar message' : 'Star message'} style={styles.menuButton} onPress={() => {onMessagePreference(actionMessage.id, 'starredIds'); setActionId(null);}}><Text style={styles.menuText}>{starredIds?.includes(actionMessage.id) ? 'Unstar' : 'Star'}</Text></TouchableOpacity>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel={pinnedIds?.includes(actionMessage.id) ? 'Unpin message' : 'Pin message'} style={styles.menuButton} onPress={() => {onMessagePreference(actionMessage.id, 'pinnedIds'); setActionId(null);}}><Text style={styles.menuText}>{pinnedIds?.includes(actionMessage.id) ? 'Unpin' : 'Pin locally'}</Text></TouchableOpacity>
            </> : null}
            {connected && !isSubmitting ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Reply to message" style={styles.menuButton} onPress={() => {setReplyId(actionMessage.id); setActionId(null);}}><Text style={styles.menuText}>Reply</Text></TouchableOpacity> : null}
            {onForwardMessage ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Forward message" style={styles.menuButton} onPress={() => {setActionId(null); onForwardMessage(actionMessage);}}><Text style={styles.menuText}>Forward as text</Text></TouchableOpacity> : null}
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close message actions" style={styles.menuButton} onPress={() => setActionId(null)}><Text style={styles.menuText}>Close</Text></TouchableOpacity>
          </View>
        </View>
      </Modal> : null}
      <View style={styles.historyActions}>
      {unreadIndex >= 0 ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Jump to first unread message" onPress={() => {setPageSize(n => Math.max(n, unreadIndex + 1)); setJumpUnread(true);}} style={styles.menuButton}><Text style={styles.menuText}>↑ First unread</Text></TouchableOpacity> : null}
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Jump to latest message" onPress={() => listRef.current?.scrollToOffset({offset: 0, animated: true})} style={styles.menuButton}><Text style={styles.menuText}>↓ Latest</Text></TouchableOpacity>
      </View>
      <View style={styles.composerArea}>
        {!dictation.active && <ScrollView style={[styles.composerAccessories, keyboardOpen && {maxHeight: accessoryMaxHeight}]} keyboardShouldPersistTaps="always" nestedScrollEnabled>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Quick messages" onPress={() => setQuickOpen(v => !v)} style={styles.menuButton}><Text style={styles.menuText}>Quick messages</Text></TouchableOpacity>
        {quickOpen && <ScrollView style={{maxHeight: 180}} keyboardShouldPersistTaps="always" nestedScrollEnabled><View style={styles.quick}>{templates.map((text, index) => <TouchableOpacity key={index} accessibilityRole="button" accessibilityLabel={text} style={styles.quickItem} onPress={() => {if (validateCarrierText(text).valid) onDraft(text); setQuickOpen(false);}}><Text style={styles.menuText}>{text}</Text></TouchableOpacity>)}{onSaveQuickMessages && <TouchableOpacity accessibilityRole="button" accessibilityLabel="Edit quick messages" style={styles.quickItem} onPress={() => {setQuickOpen(false); setEditingQuick(true);}}><Text style={styles.menuText}>Edit templates</Text></TouchableOpacity>}</View></ScrollView>}
        {editingQuick && onSaveQuickMessages && <QuickMessageEditor initial={templates} onSave={onSaveQuickMessages} onClose={() => setEditingQuick(false)}/>}
        {replyMessage ? <View style={styles.details}>
          <Text numberOfLines={2} style={styles.menuText}>Replying to: {replyMessage.text}</Text>
          <Text style={styles.statusText}>Local reference only. Include quote to transmit it as ordinary text.</Text>
          <View style={styles.quick}>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Include reply quote" style={styles.quickItem} onPress={() => {const quoted = '> ' + replyMessage.text.replace(/\r?\n/g, ' ') + '\n' + draft; if (!validateCarrierText(quoted).valid) {Alert.alert('Quote too long', 'MeshCore permits 133 UTF-8 bytes. Shorten the draft or reply without a quote.'); return;} onDraft(quoted); setReplyId(null);}}><Text style={styles.menuText}>Include quote</Text></TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Cancel reply" style={styles.quickItem} onPress={() => setReplyId(null)}><Text style={styles.menuText}>Cancel</Text></TouchableOpacity>
          </View>
        </View> : null}
        {notice ? <Text accessibilityRole="alert" style={styles.notice}>{notice}</Text> : null}
        {voiceDestination && visible && <DictationFeedback dictation={dictation}/>}
        </ScrollView>}
        <View style={styles.composerRow}>
          {dictation.active ? <DictationRecordingControls dictation={dictation}/> : <>
          <TextInput
            ref={inputRef}
            testID="radio-ime-input"
            accessibilityLabel="Carrier message draft"
            onPressIn={() => {
              if (!visible || isSubmitting) return;
              onKeyboardRequest?.(true);
              if (inputRef.current?.isFocused()) reopenFocusedInput(findNodeHandle(inputRef.current));
            }}
            onFocus={() => {if (visible && !isSubmitting) onKeyboardRequest?.(true);}}
            onBlur={() => onKeyboardRequest?.(false)}
            multiline
            placeholder={connected ? 'Message…' : 'Connect radio to send'}
            placeholderTextColor={colors.textSecondary}
            value={draft}
            onChangeText={onDraft}
            editable={visible && !isSubmitting}
            maxLength={512}
            style={[styles.input, keyboardOpen && {maxHeight: inputMaxHeight}]}
            submitBehavior="newline"
            textAlignVertical="center"
          />
          {voiceDestination && visible && dictation.supported && <DictationButton dictation={dictation} disabled={isSubmitting}/>}
          <TouchableOpacity accessibilityRole="button"
            testID="radio-ime-send"
            accessibilityLabel="Submit channel text to radio"
            accessibilityState={{disabled: !sendEnabled}}
            disabled={!sendEnabled}
            onPress={onSend}
            style={[styles.sendButton, !sendEnabled && styles.sendDisabled]}>
            <Text style={styles.sendIcon}>{isSubmitting ? '…' : '➤'}</Text>
          </TouchableOpacity></>}
        </View>
        <Text style={[styles.byteCounter, !validation.valid && draft.trim() &&
          styles.overLimit]}>
          {validation.bytes}/133 UTF-8 bytes
          {draft.trim() && !validation.valid ? ' · Too long to send' : ''}
        </Text>
      </View>
    </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1, backgroundColor: colors.background},
  actionOverlay: {flex: 1, backgroundColor: '#0009', justifyContent: 'flex-end'},
  actionSheet: {backgroundColor: colors.surface, padding: 16, borderTopLeftRadius: 20, borderTopRightRadius: 20},
  header: {minHeight: 67, flexDirection: 'row', alignItems: 'center',
    paddingLeft: 6, paddingRight: 10, backgroundColor: colors.surface,
    borderBottomWidth: 1, borderBottomColor: colors.border},
  backButton: {width: 48, minHeight: 56, justifyContent: 'center', alignItems: 'center'},
  backIcon: {color: colors.accent, fontSize: 39, lineHeight: 48},
  avatar: {width: 42, height: 42, borderRadius: 16, backgroundColor: '#29382E',
    justifyContent: 'center', alignItems: 'center'},
  avatarText: {color: colors.accent, fontSize: 23, fontWeight: '900'},
  headerCopy: {flex: 1, marginLeft: 10},
  title: {color: colors.textPrimary, fontSize: 18, fontWeight: '900'},
  subtitle: {color: colors.success, fontSize: 11, marginTop: 2},
  offline: {color: colors.warning},
  more: {width: 48, minHeight: 56, alignItems: 'center', justifyContent: 'center'},
  moreText: {color: colors.textPrimary, fontSize: 29},
  menu: {padding: 9, backgroundColor: colors.surfaceSoft, gap: 5},
  menuButton: {minHeight: 48, paddingHorizontal: 13, justifyContent: 'center'},
  menuText: {color: colors.textPrimary, fontSize: 14},
  details: {padding: 12, backgroundColor: colors.surfaceSoft},
  detailsText: {fontSize: 13, lineHeight: 19, color: colors.textSecondary},
  statusBar: {backgroundColor: colors.surfaceSoft, paddingHorizontal: 16,
    paddingVertical: 7},
  statusText: {color: colors.warning, fontSize: 12, lineHeight: 18},
  messages: {flex: 1, minHeight: 0},
  historyActions: {flexDirection: 'row', flexShrink: 0},
  messageContent: {flexGrow: 1, paddingHorizontal: 11, paddingVertical: 12},
  bubbleWrap: {flexDirection: 'row', justifyContent: 'flex-start', marginVertical: 4,
    paddingRight: 40},
  outgoingWrap: {justifyContent: 'flex-end', paddingRight: 0, paddingLeft: 40},
  bubble: {maxWidth: '96%', minWidth: 100, paddingVertical: 9, paddingHorizontal: 12,
    borderRadius: 17},
  incomingBubble: {backgroundColor: colors.surfaceSoft, borderTopLeftRadius: 5},
  outgoingBubble: {backgroundColor: '#304820', borderTopRightRadius: 5},
  sender: {fontSize: 11, color: colors.accent, fontWeight: '800', marginBottom: 4},
  message: {color: colors.textPrimary, fontSize: 16, lineHeight: 23},
  outgoingMessage: {color: colors.textPrimary},
  bubbleFooter: {flexDirection: 'row', justifyContent: 'flex-end', marginTop: 4},
  time: {color: colors.textSecondary, fontSize: 11},
  outgoingTime: {color: '#C0D6B7'},
  delivery: {color: '#C0D6B7', fontSize: 11, marginTop: 3, textAlign: 'right'},
  failed: {color: colors.warning},
  dateWrap: {alignItems: 'center', paddingVertical: 11},
  dateText: {color: colors.textSecondary, fontSize: 11,
    backgroundColor: colors.surface, paddingHorizontal: 13, paddingVertical: 6,
    borderRadius: 13, overflow: 'hidden'},
  empty: {padding: 26, alignItems: 'center'},
  emptyIcon: {color: colors.accent, fontSize: 34},
  emptyTitle: {color: colors.textPrimary, fontSize: 16, fontWeight: '900', marginTop: 9},
  emptyBody: {color: colors.textSecondary, fontSize: 13, lineHeight: 19,
    textAlign: 'center', marginTop: 7},
  quick: {flexDirection: 'row', flexWrap: 'wrap', gap: 5},
  quickItem: {minHeight: 48, paddingHorizontal: 8, justifyContent: 'center', backgroundColor: colors.surfaceSoft},
  composerArea: {flexShrink: 1, minHeight: 0, paddingHorizontal: 10, paddingTop: 8, paddingBottom: 6,
    borderTopColor: colors.border, borderTopWidth: 1,
    backgroundColor: colors.surface},
  composerAccessories: {flexGrow: 0, flexShrink: 1},
  composerRow: {flexDirection: 'row', alignItems: 'flex-end', gap: 8, flexShrink: 0},
  input: {flex: 1, minHeight: 50, maxHeight: 126, borderRadius: 22,
    paddingHorizontal: 15, paddingVertical: 8, color: colors.textPrimary,
    backgroundColor: colors.surfaceSoft, fontSize: 16},
  sendButton: {width: 54, height: 54, borderRadius: 20,
    backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center'},
  sendDisabled: {opacity: 0.35},
  sendIcon: {fontSize: 21, color: colors.background, fontWeight: '900'},
  byteCounter: {color: colors.textSecondary, fontSize: 11,
    alignSelf: 'flex-end', marginRight: 67, marginTop: 4},
  overLimit: {color: colors.warning},
  notice: {color: colors.warning, fontSize: 12, lineHeight: 19, marginBottom: 8},
});
