const express = require("express");
const app = express();
const http = require("http");
const { Server } = require("socket.io");
const ACTIONS = require("./Actions");
const cors = require("cors");
const { executeCode, stopExecution } = require("./execute");
const { AccessToken } = require("livekit-server-sdk");

require("dotenv").config();

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"],
  },
});

app.use(cors());
app.use(express.json());

// --- WECODE EDITOR STATE ---

const userSocketMap = {};
const roomsState = {};

function getAllClients(roomId) {
  return Array.from(io.sockets.adapter.rooms.get(roomId) || []).map(
    (socketId) => {
      return {
        socketId,
        username: userSocketMap[socketId]?.username,
        email: userSocketMap[socketId]?.email,
        isHost: roomsState[roomId]?.currentHostSocketId === socketId,
      };
    },
  );
}

// Function to handle host fallback logic
function assignNextHost(roomId) {
  const clients = getAllClients(roomId);
  if (clients.length > 0) {
    // Assign the oldest connected participant as fallback
    roomsState[roomId].currentHostSocketId = clients[0].socketId;
    io.in(roomId).emit(ACTIONS.HOST_UPDATED, {
      hostSocketId: clients[0].socketId,
    });
  } else {
    delete roomsState[roomId];
  }
}

// --- SOCKET CONNECTIONS ---

io.on("connection", (socket) => {
  socket.on(ACTIONS.JOIN, ({ roomId, username, email }) => {
    const clients = getAllClients(roomId);

    const isEmailTaken = clients.some((client) => client.email === email);
    if (isEmailTaken) {
      socket.emit("join_error", {
        message: "A user with this email is already in the room.",
      });
      return;
    }

    userSocketMap[socket.id] = { username, email, roomId };
    socket.join(roomId);

    // --- HOST LOGIC ---
    if (!roomsState[roomId]) {
      roomsState[roomId] = {
        originalHostEmail: email,
        currentHostSocketId: socket.id,
      };
    } else if (roomsState[roomId].originalHostEmail === email) {
      roomsState[roomId].currentHostSocketId = socket.id;
    }

    const updatedClients = getAllClients(roomId);
    io.in(roomId).emit(ACTIONS.JOINED, {
      clients: updatedClients,
      username,
      email,
      socketId: socket.id,
      hostSocketId: roomsState[roomId].currentHostSocketId,
    });
  });

  // --- CODE SYNC LOGIC ---
  socket.on(ACTIONS.CODE_CHANGE, ({ roomId, code }) => {
    socket.in(roomId).emit(ACTIONS.CODE_CHANGE, { code });
  });

  socket.on(ACTIONS.SYNC_CODE, ({ socketId, code }) => {
    io.to(socketId).emit(ACTIONS.CODE_CHANGE, { code });
  });

  socket.on("typing", ({ roomId, username }) => {
    socket.in(roomId).emit("typing", { username });
  });

  // Broadcast cursor movements
  socket.on("cursor-move", ({ roomId, username, cursor }) => {
    socket.in(roomId).emit("cursor-move", { username, cursor });
  });

  // --- HOST CONTROLS LOGIC ---
  socket.on(ACTIONS.ACTION_MUTE, ({ targetSocketId }) => {
    io.to(targetSocketId).emit(ACTIONS.FORCE_MUTE);
  });

  socket.on(ACTIONS.ACTION_VIDEO_OFF, ({ targetSocketId }) => {
    io.to(targetSocketId).emit(ACTIONS.FORCE_VIDEO_OFF);
  });

  socket.on(ACTIONS.ACTION_KICK, ({ targetSocketId, roomId }) => {
    io.to(targetSocketId).emit(ACTIONS.KICKED);
  });

  socket.on(ACTIONS.END_MEETING, ({ roomId }) => {
    socket.in(roomId).emit(ACTIONS.MEETING_ENDED);
    io.in(roomId).socketsLeave(roomId);
    delete roomsState[roomId];
  });

  // --- DISCONNECT LOGIC ---
  socket.on("disconnecting", () => {
    const user = userSocketMap[socket.id];
    if (user) {
      const roomId = user.roomId;
      socket.in(roomId).emit(ACTIONS.DISCONNECTED, {
        socketId: socket.id,
        username: user.username,
        email: user.email,
      });

      // If the host leaves, trigger fallback logic
      if (
        roomsState[roomId] &&
        roomsState[roomId].currentHostSocketId === socket.id
      ) {
        socket.leave(roomId);
        assignNextHost(roomId);
      }
    }
    delete userSocketMap[socket.id];
  });
});

// --- EXECUTION API (Docker) ---

app.post("/execute", async (req, res) => {
  const { code, language, input, jobId } = req.body;

  if (!code || !language) {
    return res.status(400).json({ error: "Code and language are required" });
  }

  try {
    const result = await executeCode(language, code, input, jobId);
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/execute/stop", async (req, res) => {
  const { jobId } = req.body;
  if (!jobId) return res.status(400).json({ error: "Job ID required" });

  try {
    await stopExecution(jobId);
    res.json({ success: true, message: "Execution stopped" });
  } catch (error) {
    res.status(500).json({ error: "Failed to stop execution" });
  }
});

// --- LIVEKIT TOKEN API ---

app.post("/get-video-token", async (req, res) => {
  const { roomName, participantName, email } = req.body;

  if (!roomName || !participantName || !email) {
    return res
      .status(400)
      .json({ error: "roomName, participantName, and email are required" });
  }

  try {
    const at = new AccessToken(
      process.env.LIVEKIT_API_KEY,
      process.env.LIVEKIT_API_SECRET,
      {
        identity: email,
        name: participantName,
        ttl: "2h",
      },
    );

    at.addGrant({
      roomJoin: true,
      room: roomName,
      canPublish: true,
      canSubscribe: true,
    });

    const token = await at.toJwt();

    res.json({ token });
  } catch (error) {
    console.error("LiveKit Token Error:", error);
    res.status(500).json({ error: "Failed to generate video token" });
  }
});

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`Listening on port ${PORT}`);
});
