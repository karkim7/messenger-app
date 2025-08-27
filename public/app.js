const socket = io();

let currentUser = null;
let currentConversationId = null;
let currentContact = null;
let typingTimer;
const TYPING_TIMEOUT = 1000;

document.addEventListener('DOMContentLoaded', function() {
    const savedUser = localStorage.getItem('currentUser');
    if (savedUser) {
        currentUser = JSON.parse(savedUser);
        showMainApp();
        loadContacts();
        socket.emit('user-online', currentUser.id);
    }

    document.getElementById('login-btn').addEventListener('click', login);
    document.getElementById('register-btn').addEventListener('click', register);
    document.getElementById('send-btn').addEventListener('click', sendMessage);
    document.getElementById('logout-btn').addEventListener('click', logout);
    document.getElementById('show-register-link').addEventListener('click', showRegister);
    document.getElementById('show-login-link').addEventListener('click', showLogin);

    document.getElementById('message-text').addEventListener('keypress', function(e) {
        if (e.key === 'Enter') {
            sendMessage();
        }
    });
    document.getElementById('message-text').addEventListener('input', handleTyping);

    // File upload
    document.getElementById('file-btn').addEventListener('click', () => {
        document.getElementById('file-input').click();
    });
    document.getElementById('file-input').addEventListener('change', handleFileUpload);
});

function showRegister() {
    document.getElementById('login-form').style.display = 'none';
    document.getElementById('register-form').style.display = 'block';
}
function showLogin() {
    document.getElementById('register-form').style.display = 'none';
    document.getElementById('login-form').style.display = 'block';
}

async function register() {
    const name = document.getElementById('register-name').value;
    const phone = document.getElementById('register-phone').value;
    const email = document.getElementById('register-email').value;

    try {
        const response = await fetch('/api/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, phone, email })
        });
        const data = await response.json();
        if (response.ok) {
            alert('Registration successful! Please login.');
            showLogin();
        } else {
            alert('Error: ' + data.message);
        }
    } catch (error) {
        alert('Registration failed.');
    }
}

async function login() {
    const phone = document.getElementById('login-phone').value;
    try {
        const response = await fetch('/api/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone })
        });
        const data = await response.json();
        if (response.ok) {
            currentUser = data.user;
            localStorage.setItem('currentUser', JSON.stringify(currentUser));
            showMainApp();
            loadContacts();
            socket.emit('user-online', currentUser.id);
        } else {
            alert('Error: ' + data.message);
        }
    } catch (error) {
        alert('Login failed.');
    }
}

function logout() {
    currentUser = null;
    currentConversationId = null;
    currentContact = null;
    localStorage.removeItem('currentUser');
    document.getElementById('main-container').style.display = 'none';
    document.getElementById('auth-container').style.display = 'block';
    document.getElementById('login-form').style.display = 'block';
    document.getElementById('register-form').style.display = 'none';
}

function showMainApp() {
    document.getElementById('auth-container').style.display = 'none';
    document.getElementById('main-container').style.display = 'block';
    document.getElementById('current-user').textContent = currentUser.name;
}

async function loadContacts() {
    try {
        const response = await fetch(`/api/contacts?userId=${currentUser.id}`);
        const contacts = await response.json();
        const contactsContainer = document.getElementById('contacts');
        contactsContainer.innerHTML = '';
        const contactIds = contacts.map(contact => contact.id);
        socket.emit('check-users-status', contactIds, (statusMap) => {
            contacts.forEach(contact => {
                const status = statusMap[contact.id] || 'offline';
                const contactElement = createContactElement(contact, status);
                contactsContainer.appendChild(contactElement);
            });
        });
    } catch (error) {
        console.error('Error loading contacts:', error);
    }
}

function createContactElement(contact, status) {
    const contactElement = document.createElement('div');
    contactElement.className = 'contact';
    contactElement.dataset.userId = contact.id;
    contactElement.innerHTML = `
        <div class="contact-info">
            <div class="contact-name">${contact.name}</div>
            <div class="contact-phone">${contact.phone_number}</div>
        </div>
        <div class="contact-status ${status}"></div>
    `;
    contactElement.addEventListener('click', () => selectContact(contact));
    return contactElement;
}

function updateContactStatus(userId, status) {
    const contactElement = document.querySelector(`.contact[data-user-id="${userId}"]`);
    if (contactElement) {
        const statusElement = contactElement.querySelector('.contact-status');
        statusElement.className = `contact-status ${status}`;
    }
}

async function selectContact(contact) {
    currentContact = contact;
    document.getElementById('current-contact').textContent = `Chat with ${contact.name}`;
    if (currentConversationId) {
        socket.emit('leave-conversation', currentConversationId);
    }
    try {
        const response = await fetch(`/api/conversation/${contact.id}?userId=${currentUser.id}`);
        const conversationData = await response.json();
        currentConversationId = conversationData.conversationId;
        displayMessages(conversationData.messages);
        socket.emit('join-conversation', currentConversationId);
    } catch (error) {
        console.error('Error loading conversation:', error);
    }
}

function displayMessages(messages) {
    const messagesContainer = document.getElementById('messages-container');
    messagesContainer.innerHTML = '';
    messages.forEach(message => {
        const messageElement = createMessageElement(message);
        messagesContainer.appendChild(messageElement);
    });
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
}

async function sendMessage() {
    const messageText = document.getElementById('message-text').value;
    if (!messageText.trim() || !currentConversationId) return;
    socket.emit('send-message', {
        conversationId: currentConversationId,
        messageText,
        senderId: currentUser.id
    });
    document.getElementById('message-text').value = '';
}

async function handleFileUpload(e) {
    const file = e.target.files[0];
    if (!file || !currentConversationId) return;
    const formData = new FormData();
    formData.append('file', file);
    try {
        const response = await fetch('/api/upload', {
            method: 'POST',
            body: formData
        });
        const data = await response.json();
        if (response.ok) {
            socket.emit('send-message', {
                conversationId: currentConversationId,
                senderId: currentUser.id,
                fileUrl: data.fileUrl,
                fileName: data.fileName
            });
        } else {
            alert('Upload failed: ' + data.message);
        }
    } catch (error) {
        alert('File upload failed.');
    } finally {
        e.target.value = '';
    }
}

function handleTyping() {
    if (!currentConversationId) return;
    socket.emit('typing-start', { conversationId: currentConversationId, userId: currentUser.id });
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => {
        socket.emit('typing-stop', { conversationId: currentConversationId, userId: currentUser.id });
    }, TYPING_TIMEOUT);
}

// Socket events
socket.on('new-message', (messageData) => {
    if (currentConversationId === messageData.conversation_id) {
        const messagesContainer = document.getElementById('messages-container');
        const messageElement = createMessageElement(messageData);
        messagesContainer.appendChild(messageElement);
        messagesContainer.scrollTop = messagesContainer.scrollHeight;
    }
});
socket.on('user-typing', (data) => {
    const typingIndicator = document.getElementById('typing-indicator');
    typingIndicator.style.display = data.isTyping ? 'block' : 'none';
});
socket.on('message-error', (data) => {
    alert('Message failed: ' + data.error);
});
socket.on('user-status-change', (data) => {
    updateContactStatus(data.userId, data.status);
});

function createMessageElement(message) {
    const messageElement = document.createElement('div');
    messageElement.className = `message ${message.sender_id === currentUser.id ? 'sent' : 'received'}`;
    let content = `<div class="message-sender">${message.sender_name}</div>`;
    if (message.file_url) {
        if (/\.(jpg|jpeg|png|gif)$/i.test(message.file_name)) {
            content += `<img src="${message.file_url}" class="shared-image">`;
        } else {
            content += `<a href="${message.file_url}" target="_blank">📎 ${message.file_name}</a>`;
        }
    } else if (message.message_text) {
        content += `<div class="message-text">${message.message_text}</div>`;
    }
    content += `<div class="message-time">${new Date(message.sent_at).toLocaleTimeString()}</div>`;
    messageElement.innerHTML = content;
    return messageElement;
}
