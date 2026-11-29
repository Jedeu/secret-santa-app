/** @jest-environment jsdom */
import React from 'react';
import { render, fireEvent, screen } from '@testing-library/react';
import Chat from '@/components/Chat';
import { enqueueMessage } from '@/lib/message-outbox';

jest.mock('@/hooks/useRealtimeMessages', () => ({
    updateLastReadTimestamp: jest.fn(),
    useOtherUserLastRead: jest.fn(() => null)
}));

jest.mock('@/hooks/useTypingIndicator', () => ({
    useTypingIndicator: jest.fn(() => false)
}));

jest.mock('@/lib/typing-client', () => ({
    setTyping: jest.fn(),
    clearTyping: jest.fn()
}));

jest.mock('@/components/ClientProviders', () => ({
    useToast: () => ({ showToast: jest.fn() })
}));

jest.mock('@/lib/message-outbox', () => ({
    enqueueMessage: jest.fn(),
    getConversationOutboxMessages: jest.fn(() => []),
    subscribeOutbox: jest.fn(() => jest.fn()),
    drainOutboxForUser: jest.fn(() => Promise.resolve({ delivered: 1, retried: 0, failed: 0, skipped: 0 })),
    retryOutboxMessage: jest.fn(() => true),
    createClientMessageId: jest.fn(() => 'client-id')
}));

// react-markdown is ESM-only and does not load under Jest; this renders through the
// chat's own paragraph component. The real paragraph split is checked end to end.
jest.mock('react-markdown', () => {
    const MockReactMarkdown = ({ children, components }) => {
        const Paragraph = components?.p || 'p';
        return <Paragraph>{children}</Paragraph>;
    };
    MockReactMarkdown.displayName = 'MockReactMarkdown';
    return MockReactMarkdown;
});
jest.mock('remark-gfm', () => () => { });
jest.mock('emoji-picker-react', () => {
    const MockEmojiPicker = () => <div>EmojiPicker</div>;
    MockEmojiPicker.displayName = 'MockEmojiPicker';
    return MockEmojiPicker;
});

window.HTMLElement.prototype.scrollIntoView = jest.fn();

describe('Chat multiline messages', () => {
    const me = { id: 'recipient-1', name: 'Rita' };
    const santa = { id: 'santa-1', name: 'Hidden Name' };
    const conversationId = 'santa_santa-1_recipient_recipient-1';

    function renderChat(messages = []) {
        return render(
            <Chat
                currentUser={me}
                authUid="uid-1"
                otherUser={santa}
                isSantaChat
                unreadCount={0}
                messages={messages}
                conversationId={conversationId}
            />
        );
    }

    function usePointer(coarse) {
        window.matchMedia = jest.fn((query) => ({ matches: coarse && query === '(pointer: coarse)' }));
    }

    // fireEvent returns false when a handler prevented the default (here: the new line).
    function pressEnter(composer, options = {}) {
        return fireEvent.keyDown(composer, { key: 'Enter', ...options });
    }

    beforeEach(() => {
        jest.clearAllMocks();
    });

    afterEach(() => {
        delete window.matchMedia;
    });

    test('the composer is a textarea', () => {
        renderChat();
        expect(screen.getByPlaceholderText('Type a message...').tagName).toBe('TEXTAREA');
    });

    test('on a computer Enter sends and Shift+Enter leaves the new line to the textarea', () => {
        usePointer(false);
        renderChat();
        const composer = screen.getByPlaceholderText('Type a message...');

        fireEvent.change(composer, { target: { value: 'Line one' } });
        expect(pressEnter(composer, { shiftKey: true })).toBe(true);
        expect(enqueueMessage).not.toHaveBeenCalled();

        fireEvent.change(composer, { target: { value: 'Line one\nLine two' } });
        expect(pressEnter(composer)).toBe(false);
        expect(enqueueMessage).toHaveBeenCalledWith(expect.objectContaining({ content: 'Line one\nLine two' }));
        expect(composer.value).toBe('');
    });

    test('on a computer Enter does nothing while Send is disabled or an IME is composing', () => {
        usePointer(false);
        renderChat();
        const composer = screen.getByPlaceholderText('Type a message...');

        expect(pressEnter(composer)).toBe(false);
        fireEvent.change(composer, { target: { value: 'かな' } });
        expect(pressEnter(composer, { isComposing: true })).toBe(true);
        expect(enqueueMessage).not.toHaveBeenCalled();
    });

    test('on a touch screen Enter is a new line and only the send button sends', () => {
        usePointer(true);
        renderChat();
        const composer = screen.getByPlaceholderText('Type a message...');

        fireEvent.change(composer, { target: { value: 'Line one' } });
        expect(pressEnter(composer)).toBe(true);
        expect(enqueueMessage).not.toHaveBeenCalled();

        fireEvent.change(composer, { target: { value: 'Line one\nLine two' } });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));
        expect(enqueueMessage).toHaveBeenCalledWith(expect.objectContaining({ content: 'Line one\nLine two' }));
    });

    test('bubble text sits in a paragraph that keeps its line breaks', () => {
        renderChat([{
            id: '11111111-1111-4111-8111-111111111111',
            fromId: santa.id,
            toId: me.id,
            content: 'Ho ho ho!\nAny hints?',
            timestamp: '2026-12-01T10:00:00.000Z',
            conversationId,
        }]);

        const paragraph = document.querySelector('[data-message-id] p');
        expect(paragraph.className).toBe('message-paragraph');
        expect(paragraph.textContent).toBe('Ho ho ho!\nAny hints?');
    });
});
