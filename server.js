const express = require('express');
const { MongoClient, ObjectId } = require('mongodb');
const path = require('path');
const http = require('http');
const socketIo = require('socket.io');
const multer = require('multer');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const io = socketIo(server);
const PORT = process.env.PORT || 3000;

// ======= CORS MIDDLEWARE =======
app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', 'http://localhost:3000');
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Credentials', 'true');
    
    if (req.method === 'OPTIONS') {
        return res.sendStatus(200);
    }
    next();
});

// ======= BASIC MIDDLEWARE =======
app.use(express.json());
app.use(express.static('public'));

// ======= FILE UPLOAD SETUP =======
const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir);
}

const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadDir),
    filename: (req, file, cb) => {
        const uniqueName = Date.now() + '-' + file.originalname;
        cb(null, uniqueName);
    }
});
const upload = multer({ storage });

app.use('/uploads', express.static(uploadDir));

// Upload route
app.post('/api/upload', upload.single('file'), (req, res) => {
    if (!req.file) return res.status(400).json({ message: 'No file uploaded' });

    const fileUrl = `/uploads/${req.file.filename}`;
    res.json({
        message: 'File uploaded successfully',
        fileUrl,
        fileName: req.file.originalname
    });
});

// ======= TEST ROUTE =======
app.get('/api/test', (req, res) => {
    res.json({ 
        message: 'API is working!', 
        timestamp: new Date(),
        status: 'OK'
    });
});

// MongoDB Connection

const uri = process.env.MONGO_URI;



const client = new MongoClient(uri);
let db;

// Connect to MongoDB
async function connectToDatabase() {
    try {
        await client.connect();
        console.log('Connected to MongoDB successfully!');
        
        db = client.db('MessengerDB');
        
        const collections = await db.listCollections().toArray();
        const collectionNames = collections.map(col => col.name);
        
        if (!collectionNames.includes('users')) {
            await db.createCollection('users');
            console.log('Created users collection');
        }
        
        if (!collectionNames.includes('conversations')) {
            await db.createCollection('conversations');
            console.log('Created conversations collection');
        }
        
        if (!collectionNames.includes('messages')) {
            await db.createCollection('messages');
            console.log('Created messages collection');
        }
        
    } catch (err) {
        console.error('Database connection failed: ', err);
        process.exit(1);
    }
}

// ======= API ROUTES =======

// Register a new user
app.post('/api/register', async (req, res) => {
    const { name, phone, email } = req.body;
    
    if (!name || !phone || !email) {
        return res.status(400).json({ message: 'All fields are required' });
    }
    
    try {
        const existingUser = await db.collection('users').findOne({
            $or: [{ phone_number: phone }, { email: email }]
        });
        
        if (existingUser) {
            return res.status(400).json({ message: 'User with this phone or email already exists' });
        }
        
        const result = await db.collection('users').insertOne({
            name,
            phone_number: phone,
            email,
            created_at: new Date()
        });
        
        res.status(201).json({ 
            message: 'User created successfully', 
            userId: result.insertedId 
        });
        
    } catch (error) {
        console.error('Registration error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Login user
app.post('/api/login', async (req, res) => {
    const { phone } = req.body;
    
    if (!phone) {
        return res.status(400).json({ message: 'Phone number is required' });
    }
    
    try {
        const user = await db.collection('users').findOne({ phone_number: phone });
        
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }
        
        res.json({ 
            message: 'Login successful', 
            user: { 
                id: user._id, 
                name: user.name, 
                phone: user.phone_number, 
                email: user.email 
            } 
        });
        
    } catch (error) {
        console.error('Login error:', error);
        res.status(500).json({ message: 'Database error' });
    }
});

// Get all contacts
app.get('/api/contacts', async (req, res) => {
    const userId = req.query.userId;
    
    if (!userId) {
        return res.status(400).json({ message: 'User ID is required' });
    }
    
    try {
        const contacts = await db.collection('users').find({
            _id: { $ne: new ObjectId(userId) }
        }).project({
            name: 1,
            phone_number: 1,
            email: 1
        }).toArray();
        
        const formattedContacts = contacts.map(contact => ({
            id: contact._id,
            name: contact.name,
            phone_number: contact.phone_number,
            email: contact.email
        }));
        
        res.json(formattedContacts);
        
    } catch (error) {
        console.error('Contacts error:', error);
        res.status(500).json({ message: 'Database error' });
    }
});

// Get or create conversation
app.get('/api/conversation/:contactId', async (req, res) => {
    const contactId = req.params.contactId;
    const userId = req.query.userId;
    
    if (!userId || !contactId) {
        return res.status(400).json({ message: 'User ID and Contact ID are required' });
    }
    
    try {
        const existingConversation = await db.collection('conversations').findOne({
            participants: { 
                $all: [ new ObjectId(userId), new ObjectId(contactId) ] 
            },
            $expr: { $eq: [{ $size: "$participants" }, 2] }
        });
        
        if (existingConversation) {
            const messages = await db.collection('messages')
                .find({ conversation_id: existingConversation._id })
                .sort({ sent_at: 1 })
                .toArray();
            
            const formattedMessages = await Promise.all(messages.map(async (message) => {
                const sender = await db.collection('users').findOne(
                    { _id: new ObjectId(message.sender_id) },
                    { projection: { name: 1 } }
                );
                
                return {
                    id: message._id,
                    conversation_id: message.conversation_id,
                    sender_id: message.sender_id,
                    sender_name: sender ? sender.name : 'Unknown',
                    message_text: message.message_text,
                    file_url: message.file_url,
                    file_name: message.file_name,
                    sent_at: message.sent_at
                };
            }));
            
            res.json({
                conversationId: existingConversation._id,
                messages: formattedMessages
            });
            
        } else {
            const conversationResult = await db.collection('conversations').insertOne({
                participants: [ new ObjectId(userId), new ObjectId(contactId) ],
                created_at: new Date()
            });
            
            res.json({
                conversationId: conversationResult.insertedId,
                messages: []
            });
        }
        
    } catch (error) {
        console.error('Conversation error:', error);
        res.status(500).json({ message: 'Database error' });
    }
});

// Send message (text or file)
app.post('/api/message', async (req, res) => {
    const { conversationId, messageText, senderId, fileUrl, fileName } = req.body;
    
    if (!conversationId || !senderId) {
        return res.status(400).json({ message: 'Missing required fields' });
    }
    
    try {
        const result = await db.collection('messages').insertOne({
            conversation_id: new ObjectId(conversationId),
            sender_id: new ObjectId(senderId),
            message_text: messageText || null,
            file_url: fileUrl || null,
            file_name: fileName || null,
            sent_at: new Date()
        });
        
        res.json({ 
            message: 'Message sent successfully', 
            messageId: result.insertedId 
        });
        
    } catch (error) {
        console.error('Send message error:', error);
        res.status(500).json({ message: 'Failed to send message' });
    }
});

// ======= SOCKET.IO =======
const onlineUsers = new Map();

io.on('connection', (socket) => {
    console.log('User connected:', socket.id);

    socket.on('user-online', (userId) => {
        onlineUsers.set(userId, socket.id);
        io.emit('user-status-change', { userId, status: 'online' });
    });

    socket.on('disconnect', () => {
        for (let [userId, socketId] of onlineUsers.entries()) {
            if (socketId === socket.id) {
                onlineUsers.delete(userId);
                io.emit('user-status-change', { userId, status: 'offline' });
                break;
            }
        }
    });

    socket.on('check-users-status', (userIds, callback) => {
        const statusMap = {};
        userIds.forEach(userId => {
            statusMap[userId] = onlineUsers.has(userId) ? 'online' : 'offline';
        });
        callback(statusMap);
    });

    socket.on('join-conversation', (conversationId) => {
        socket.join(conversationId);
    });

    socket.on('leave-conversation', (conversationId) => {
        socket.leave(conversationId);
    });

    socket.on('send-message', async (data) => {
        try {
            const { conversationId, messageText, senderId, fileUrl, fileName } = data;
            
            const result = await db.collection('messages').insertOne({
                conversation_id: new ObjectId(conversationId),
                sender_id: new ObjectId(senderId),
                message_text: messageText || null,
                file_url: fileUrl || null,
                file_name: fileName || null,
                sent_at: new Date()
            });

            const sender = await db.collection('users').findOne(
                { _id: new ObjectId(senderId) },
                { projection: { name: 1 } }
            );

            const messageData = {
                _id: result.insertedId,
                conversation_id: conversationId,
                sender_id: senderId,
                sender_name: sender ? sender.name : 'Unknown',
                message_text: messageText || null,
                file_url: fileUrl || null,
                file_name: fileName || null,
                sent_at: new Date()
            };

            io.to(conversationId).emit('new-message', messageData);
        } catch (error) {
            console.error('Error sending message via socket:', error);
            socket.emit('message-error', { error: 'Failed to send message' });
        }
    });

    socket.on('typing-start', (data) => {
        const { conversationId, userId } = data;
        socket.to(conversationId).emit('user-typing', { userId, isTyping: true });
    });

    socket.on('typing-stop', (data) => {
        const { conversationId, userId } = data;
        socket.to(conversationId).emit('user-typing', { userId, isTyping: false });
    });
});

// Serve index.html
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

async function startServer() {
    await connectToDatabase();
    server.listen(PORT, () => {
        console.log(`Server running on port ${PORT}`);
    });
}

process.on('SIGINT', async () => {
    io.disconnectSockets();
    await client.close();
    process.exit(0);
});

startServer().catch(console.error);
