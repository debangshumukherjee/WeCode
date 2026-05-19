import React, { useState, useRef, useEffect } from "react";
import toast from "react-hot-toast";
import ACTIONS from "../Actions";
import Client from "../components/Client";
import Editor from "../components/Editor";
import VideoDock from "../components/VideoDock";
import { initSocket } from "../socket";
import { v4 as uuidv4 } from "uuid";
import {
  useLocation,
  useNavigate,
  Navigate,
  useParams,
} from "react-router-dom";

const EditorPage = () => {
  const socketRef = useRef(null);
  const codeRef = useRef(null);
  const location = useLocation();
  const { roomId } = useParams();
  const navigate = useNavigate();

  const username = location.state?.username || "Guest";
  const email = location.state?.email || "guest@example.com";

  // --- UI & Editor State ---
  const [clients, setClients] = useState([]);
  const [output, setOutput] = useState("");
  const [input, setInput] = useState("");
  const [language, setLanguage] = useState("javascript");
  const [isRunning, setIsRunning] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [isConfirmingEnd, setIsConfirmingEnd] = useState(false);
  const [activeTab, setActiveTab] = useState("editor");
  const [videoToken, setVideoToken] = useState(null);

  // --- Host & Execution State ---
  const [hostSocketId, setHostSocketId] = useState(null);
  const [confirmModal, setConfirmModal] = useState({
    show: false,
    action: null,
    user: null,
  });
  const [currentJobId, setCurrentJobId] = useState(null);

  const isHost = socketRef.current?.id === hostSocketId;

  useEffect(() => {
    let isMounted = true;

    // 1. Fetch LiveKit Video Token
    const fetchToken = async () => {
      try {
        const response = await fetch(
          `${import.meta.env.VITE_BACKEND_URL || "http://localhost:5000"}/get-video-token`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              roomName: roomId,
              email,
              participantName: username,
            }),
          },
        );
        const data = await response.json();

        if (isMounted) setVideoToken(data.token);
      } catch (error) {
        toast.error("Failed to connect to video server");
      }
    };

    if (username && roomId) fetchToken();

    // 2. Initialize WeCode Code Sync & Host Socket
    const init = async () => {
      socketRef.current = initSocket();
      const socket = socketRef.current;

      socket.on("connect_error", (err) => handleErrors(err));
      socket.on("connect_failed", (err) => handleErrors(err));

      function handleErrors(e) {
        if (socketRef.current) socketRef.current.disconnect();
        toast.error("Socket connection failed, try again later.");
        navigate("/");
      }

      socket.on("join_error", ({ message }) => {
        toast.error(message);
        navigate("/");
      });

      socket.emit(ACTIONS.JOIN, { roomId, email, username });

      socket.on(
        ACTIONS.JOINED,
        ({
          clients,
          username: joinedName,
          socketId,
          hostSocketId: newHost,
        }) => {
          if (socketId !== socketRef.current.id)
            toast.success(`${joinedName} joined the room.`);
          setClients(clients);
          setHostSocketId(newHost);
          socket.emit(ACTIONS.SYNC_CODE, { code: codeRef.current, socketId });
        },
      );

      // --- HOST LISTENERS ---
      socket.on(ACTIONS.HOST_UPDATED, ({ hostSocketId: newHost }) => {
        setHostSocketId(newHost);
      });

      socket.on(ACTIONS.KICKED, () => {
        toast.error("You have been removed by the host.");
        navigate("/");
      });

      socket.on(ACTIONS.MEETING_ENDED, () => {
        toast.error("The host has ended the meeting for everyone.");
        navigate("/");
      });

      socket.on(ACTIONS.DISCONNECTED, ({ socketId, username: leftName }) => {
        toast.success(`${leftName} left the room.`);
        setClients((prev) =>
          prev.filter((client) => client.socketId !== socketId),
        );
      });
    };

    if (username) init();

    return () => {
      isMounted = false;
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current.off(ACTIONS.JOINED);
        socketRef.current.off(ACTIONS.DISCONNECTED);
        socketRef.current.off("join_error");
        socketRef.current.off(ACTIONS.HOST_UPDATED);
        socketRef.current.off(ACTIONS.KICKED);
        socketRef.current.off(ACTIONS.MEETING_ENDED);
      }
    };
  }, []);

  // --- Code Execution ---
  const runCode = async () => {
    const jobId = `job-${uuidv4()}`;
    setCurrentJobId(jobId);
    setIsRunning(true);
    setActiveTab("terminal");
    setOutput(`> Compiling...\n`);

    try {
      const response = await fetch(
        `${import.meta.env.VITE_BACKEND_URL || "http://localhost:5000"}/execute`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            code: codeRef.current,
            language,
            input,
            jobId,
          }),
        },
      );

      const data = await response.json();

      if (data.error && !data.output) {
        setOutput(`> Server Error:\n${data.error}`);
        toast.error("Execution failed");
      } else if (
        data.error &&
        data.output !== "> Execution manually stopped by user."
      ) {
        setOutput(`> Error:\n${data.output}`);
        toast.error("Execution failed");
      } else {
        setOutput(data.output || "> Program executed successfully (No output)");
        if (!data.output?.includes("stopped"))
          toast.success("Code ran successfully");
      }
    } catch (error) {
      setOutput(`> Server Connection Error: ${error.message}`);
      toast.error("Failed to connect to server");
    } finally {
      setIsRunning(false);
      setCurrentJobId(null);
    }
  };

  const stopRun = async () => {
    if (!currentJobId) return;
    setOutput((prev) => prev + `\n> Stopping execution...`);
    try {
      await fetch(
        `${import.meta.env.VITE_BACKEND_URL || "http://localhost:5000"}/execute/stop`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jobId: currentJobId }),
        },
      );
    } catch (err) {
      toast.error("Failed to stop execution");
    }
  };

  // --- Host Actions ---
  const executeHostAction = () => {
    const { action, user } = confirmModal;
    if (action === "mute")
      socketRef.current.emit(ACTIONS.ACTION_MUTE, {
        targetSocketId: user.socketId,
      });
    if (action === "video")
      socketRef.current.emit(ACTIONS.ACTION_VIDEO_OFF, {
        targetSocketId: user.socketId,
      });
    if (action === "kick")
      socketRef.current.emit(ACTIONS.ACTION_KICK, {
        targetSocketId: user.socketId,
        roomId,
      });
    setConfirmModal({ show: false, action: null, user: null });
  };

  const handleEndMeeting = () => {
    socketRef.current.emit(ACTIONS.END_MEETING, { roomId });
    navigate("/");
  };

  const copyRoomId = async () => {
    try {
      await navigator.clipboard.writeText(roomId);
      toast.success("Room ID Copied!");
    } catch (err) {
      toast.error("Could not copy Room ID");
    }
  };

  const closeLeaveModal = () => {
    setShowLeaveModal(false);
    setIsConfirmingEnd(false);
  };

  if (!location.state) return <Navigate to="/" />;

  return (
    <div className="flex h-dvh overflow-hidden bg-[#0f111a] text-[#e0e0e0] font-sans relative">
      {/* Video Dock */}
      <VideoDock token={videoToken} socketRef={socketRef} />

      {/* Mobile Sidebar Toggle */}
      {!isSidebarOpen && (
        <div
          className="md:hidden fixed top-3 left-3 z-50 p-2 bg-[#1a1d2d] rounded-lg border border-[#2b3040] shadow-lg cursor-pointer hover:bg-[#2b3040] transition-opacity duration-300"
          onClick={() => setIsSidebarOpen(true)}
        >
          <svg
            className="w-5 h-5 text-white"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M4 6h16M4 12h16M4 18h16"
            />
          </svg>
        </div>
      )}

      {/* SIDEBAR */}
      <div
        className={`fixed md:static top-0 left-0 h-full w-[280px] bg-[#1a1d2d] flex flex-col border-r border-[#2b3040] transition-transform z-[40] shadow-2xl md:shadow-none ${isSidebarOpen ? "translate-x-0" : "-translate-x-full md:translate-x-0"}`}
      >
        <div className="p-4 border-b border-[#2b3040] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <img src="/wecode.png" alt="logo" className="h-6" />
          </div>
          <button
            className="md:hidden text-gray-400"
            onClick={() => setIsSidebarOpen(false)}
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 custom-scrollbar">
          <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-4">
            Connected Members
          </h3>
          <div className="flex flex-col gap-4">
            {[...clients]
              .sort((a, b) => {
                const aIsMe = a.socketId === socketRef.current?.id;
                const bIsMe = b.socketId === socketRef.current?.id;
                const aIsHost = a.socketId === hostSocketId;
                const bIsHost = b.socketId === hostSocketId;

                if (aIsMe) return -1;
                if (bIsMe) return 1;

                if (aIsHost) return -1;
                if (bIsHost) return 1;

                return a.username.localeCompare(b.username);
              })
              .map((client) => {
                const isMe = client.socketId === socketRef.current?.id;
                const isClientHost = client.socketId === hostSocketId;

                const displayName = `${client.username} ${isMe ? "(You)" : ""} ${isClientHost ? "(Host)" : ""}`;

                return (
                  <div
                    key={client.socketId}
                    className="flex justify-between items-center group bg-[#0f111a]/50 p-2 rounded-lg border border-transparent hover:border-[#2b3040] transition-all"
                  >
                    <Client username={displayName} />

                    {/* Host Control Buttons */}
                    {isHost && !isMe && (
                      <div className="hidden group-hover:flex gap-1.5 text-xs bg-[#1a1d2d] p-1 rounded-md border border-[#2b3040]">
                        <button
                          onClick={() =>
                            setConfirmModal({
                              show: true,
                              action: "mute",
                              user: client,
                            })
                          }
                          className="p-1 hover:bg-[#2b3040] rounded"
                          title="Mute"
                        >
                          🔇
                        </button>
                        <button
                          onClick={() =>
                            setConfirmModal({
                              show: true,
                              action: "video",
                              user: client,
                            })
                          }
                          className="p-1 hover:bg-[#2b3040] rounded"
                          title="Stop Video"
                        >
                          📸
                        </button>
                        <button
                          onClick={() =>
                            setConfirmModal({
                              show: true,
                              action: "kick",
                              user: client,
                            })
                          }
                          className="p-1 hover:bg-red-500/20 text-red-500 rounded"
                          title="Remove"
                        >
                          ❌
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        </div>

        <div className="p-4 border-t border-[#2b3040] flex flex-col gap-3 shrink-0">
          <button
            className="w-full py-2.5 rounded-lg font-semibold bg-[#2b3040] hover:bg-[#3b4252] text-white transition-all text-sm border border-transparent"
            onClick={copyRoomId}
          >
            Copy Room ID
          </button>
          <button
            className="w-full py-2.5 rounded-lg font-semibold bg-[#ef4444] hover:bg-[#dc2626] text-white transition-all text-sm shadow-lg shadow-red-500/20"
            onClick={() => setShowLeaveModal(true)}
          >
            Leave Room
          </button>
        </div>
      </div>

      {/* Mobile Overlay */}
      {isSidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-[30] md:hidden"
          onClick={() => setIsSidebarOpen(false)}
        />
      )}

      {/* MAIN AREA */}
      <div className="flex-1 flex flex-col h-full relative bg-[#0f111a] z-0">
        <div className="h-14 md:h-16 bg-[#1a1d2d] border-b border-[#2b3040] flex items-center justify-end md:justify-between px-4 md:px-6 shadow-sm z-10 shrink-0">
          <div className="flex items-center gap-2 bg-[#0f111a] px-2 md:px-3 py-1.5 rounded-md border border-[#2b3040] ml-10 md:ml-0">
            <span className="text-xs font-bold text-gray-400 uppercase hidden sm:inline">
              Lang:
            </span>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="bg-transparent text-white text-xs md:text-sm outline-none cursor-pointer font-medium hover:text-[#4aee88] transition-colors"
            >
              <option value="javascript" className="bg-[#0f111a]">
                JavaScript
              </option>
              <option value="python" className="bg-[#0f111a]">
                Python 3
              </option>
              <option value="cpp" className="bg-[#0f111a]">
                C++ (GCC)
              </option>
              <option value="java" className="bg-[#0f111a]">
                Java
              </option>
            </select>
          </div>

          <div className="flex gap-2">
            {isRunning ? (
              <button
                onClick={stopRun}
                className="group relative inline-flex items-center justify-center gap-2 px-6 py-2.5 font-bold text-white transition-all duration-200 rounded-lg shadow-lg bg-red-500 hover:bg-red-600 active:scale-95"
              >
                <span className="text-sm tracking-wide">Stop Execution</span>
              </button>
            ) : (
              <button
                onClick={runCode}
                className="group relative inline-flex items-center justify-center gap-2 px-6 py-2.5 font-bold text-white transition-all duration-200 rounded-lg shadow-lg bg-gradient-to-r from-[#4aee88] to-[#2ecc71] hover:from-[#3ddc7c] hover:to-[#27ae60] active:scale-95"
              >
                <svg
                  className="w-4 h-4 fill-current group-hover:scale-110 transition-transform"
                  viewBox="0 0 24 24"
                >
                  <path d="M8 5v14l11-7z" />
                </svg>
                <span className="text-sm tracking-wide">Run Code</span>
              </button>
            )}
          </div>
        </div>

        {/* Mobile Tabs */}
        <div className="md:hidden flex border-b border-[#2b3040] bg-[#1a1d2d] shrink-0">
          <button
            className={`flex-1 py-2 text-sm font-bold ${activeTab === "editor" ? "text-[#4aee88] border-b-2 border-[#4aee88]" : "text-gray-400"}`}
            onClick={() => setActiveTab("editor")}
          >
            Code
          </button>
          <button
            className={`flex-1 py-2 text-sm font-bold ${activeTab === "terminal" ? "text-[#4aee88] border-b-2 border-[#4aee88]" : "text-gray-400"}`}
            onClick={() => setActiveTab("terminal")}
          >
            Input / Output
          </button>
        </div>

        <div className="flex-1 flex flex-col md:flex-row overflow-hidden relative">
          <div
            className={`flex-1 h-full md:border-r border-[#2b3040] relative ${activeTab === "editor" ? "block" : "hidden md:block"}`}
          >
            <Editor
              socketRef={socketRef}
              roomId={roomId}
              onCodeChange={(code) => {
                codeRef.current = code;
              }}
              language={language}
              username={username}
            />
          </div>
          <div
            className={`h-full md:w-[400px] bg-[#0f111a] flex flex-col border-l border-[#2b3040] ${activeTab === "terminal" ? "block" : "hidden md:flex"}`}
          >
            <div className="flex-1 flex flex-col border-b border-[#2b3040] relative group min-h-[150px]">
              <div className="absolute top-0 left-0 right-0 bg-[#1a1d2d] px-4 py-2 text-xs font-bold text-gray-400 border-b border-[#2b3040] flex items-center justify-between">
                <span>STDIN (Input)</span>
              </div>
              <textarea
                className="flex-1 bg-[#0f111a] text-white p-4 pt-10 resize-none outline-none font-mono text-sm custom-scrollbar"
                placeholder="Enter input..."
                value={input}
                onChange={(e) => setInput(e.target.value)}
              />
            </div>
            <div className="flex-[1.5] flex flex-col relative min-h-[150px]">
              <div className="absolute top-0 left-0 right-0 bg-[#1a1d2d] px-4 py-2 text-xs font-bold text-gray-400 border-b border-[#2b3040] flex items-center justify-between">
                <span>TERMINAL (Output)</span>
                <button
                  onClick={() => setOutput("")}
                  className="hover:text-white transition-colors text-xs"
                >
                  Clear
                </button>
              </div>
              <pre
                className={`flex-1 p-4 pt-10 overflow-auto font-mono text-sm leading-relaxed whitespace-pre-wrap custom-scrollbar ${output.includes("Error") ? "text-red-400" : "text-gray-300"}`}
              >
                {output || (
                  <span className="text-gray-600 italic">
                    // Output will appear here...
                  </span>
                )}
              </pre>
            </div>
          </div>
        </div>
      </div>

      {/* Leave / End Room Modal */}
      {showLeaveModal && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-[100] flex items-center justify-center animate-in fade-in duration-200">
          <div className="bg-[#1a1d2d] p-6 rounded-xl border border-[#2b3040] shadow-2xl w-[90%] max-w-[350px] text-center">
            {isConfirmingEnd ? (
              /* --- SECONDARY CONFIRMATION VIEW --- */
              <div className="animate-in zoom-in-95 duration-200">
                <h3 className="text-xl font-bold text-[#ef4444] mb-2">
                  End Meeting?
                </h3>
                <p className="text-gray-400 text-sm mb-6">
                  This will instantly disconnect all participants and close the
                  room permanently. Are you absolutely sure?
                </p>
                <div className="flex gap-3 justify-center">
                  <button
                    onClick={() => setIsConfirmingEnd(false)}
                    className="flex-1 py-2.5 rounded-lg font-bold bg-[#2b3040] hover:bg-[#3b4252] text-white transition-all"
                  >
                    Go Back
                  </button>
                  <button
                    onClick={handleEndMeeting}
                    className="flex-1 py-2.5 rounded-lg font-bold bg-[#ef4444] hover:bg-[#dc2626] text-white transition-all shadow-lg shadow-red-500/20"
                  >
                    Yes, End It
                  </button>
                </div>
              </div>
            ) : (
              /* --- PRIMARY MENU VIEW --- */
              <div className="animate-in zoom-in-95 duration-200">
                <h3 className="text-xl font-bold text-white mb-2">
                  {isHost ? "Meeting Options" : "Leave Room?"}
                </h3>
                <p className="text-gray-400 text-sm mb-6">
                  {isHost
                    ? "You are the host. You can leave the room or end the meeting for everyone."
                    : "Are you sure you want to leave the collaboration session?"}
                </p>
                <div className="flex flex-col gap-3 justify-center">
                  {isHost && (
                    <button
                      onClick={() => setIsConfirmingEnd(true)}
                      className="w-full py-2.5 rounded-lg font-bold bg-[#ef4444] hover:bg-[#dc2626] text-white transition-all shadow-lg shadow-red-500/20"
                    >
                      End Meeting for All
                    </button>
                  )}
                  <button
                    onClick={() => navigate("/")}
                    className="w-full py-2.5 rounded-lg font-bold bg-[#eab308] hover:bg-[#ca8a04] text-white transition-all"
                  >
                    Leave Room
                  </button>
                  <button
                    onClick={closeLeaveModal}
                    className="w-full py-2.5 rounded-lg font-bold bg-[#2b3040] hover:bg-[#3b4252] text-white transition-all"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Confirmation Modal for Host Actions */}
      {confirmModal.show && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-[100] flex items-center justify-center">
          <div className="bg-[#1a1d2d] p-6 rounded-xl border border-[#2b3040] shadow-2xl text-center max-w-[350px]">
            <h3 className="text-xl font-bold text-white mb-4">
              Confirm Action
            </h3>
            <p className="text-gray-400 mb-6">
              Are you sure you want to{" "}
              {confirmModal.action === "mute"
                ? "mute"
                : confirmModal.action === "video"
                  ? "stop video for"
                  : "remove"}{" "}
              <span className="font-bold text-white">
                {confirmModal.user?.username}
              </span>
              ?
            </p>
            <div className="flex gap-3">
              <button
                onClick={() =>
                  setConfirmModal({ show: false, action: null, user: null })
                }
                className="flex-1 py-2 bg-[#2b3040] hover:bg-[#3b4252] text-white rounded-lg font-bold"
              >
                Cancel
              </button>
              <button
                onClick={executeHostAction}
                className="flex-1 py-2 bg-red-500 hover:bg-red-600 text-white rounded-lg font-bold"
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default EditorPage;
