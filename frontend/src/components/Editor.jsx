import React, { useEffect, useRef, useState } from "react";
import Codemirror from "codemirror";
import "codemirror/lib/codemirror.css";
import "codemirror/theme/dracula.css";
import "codemirror/mode/javascript/javascript";
import "codemirror/mode/python/python";
import "codemirror/mode/clike/clike";
import "codemirror/addon/edit/closetag";
import "codemirror/addon/edit/closebrackets";
import ACTIONS from "../Actions";

const Editor = ({ socketRef, roomId, onCodeChange, language, username }) => {
  const editorRef = useRef(null);
  const remoteCursorsRef = useRef({});
  const [typingUsers, setTypingUsers] = useState([]);
  const typingTimeoutRef = useRef({});

  useEffect(() => {
    async function init() {
      editorRef.current = Codemirror.fromTextArea(
        document.getElementById("realtimeEditor"),
        {
          mode: { name: "javascript", json: true },
          theme: "dracula",
          autoCloseTags: true,
          autoCloseBrackets: true,
          lineNumbers: true,
        },
      );

      editorRef.current.on("change", (instance, changes) => {
        const { origin } = changes;
        const code = instance.getValue();
        onCodeChange(code);

        if (origin !== "setValue") {
          socketRef.current.emit(ACTIONS.CODE_CHANGE, { roomId, code });
          socketRef.current.emit("typing", { roomId, username });
        }
      });

      editorRef.current.on("cursorActivity", (instance) => {
        const cursor = instance.getCursor();
        socketRef.current.emit("cursor-move", { roomId, username, cursor });
      });
    }
    init();
  }, []);

  useEffect(() => {
    if (editorRef.current && language) {
      let mode = "javascript";
      if (language === "python") mode = "python";
      else if (language === "cpp") mode = "text/x-c++src";
      else if (language === "java") mode = "text/x-java";
      editorRef.current.setOption("mode", mode);
    }
  }, [language]);

  useEffect(() => {
    if (socketRef.current) {
      socketRef.current.on(ACTIONS.CODE_CHANGE, ({ code }) => {
        if (code !== null && editorRef.current) {
          const currentCode = editorRef.current.getValue();
          if (code !== currentCode) {
            const cursorPosition = editorRef.current.getCursor();
            editorRef.current.setValue(code);
            editorRef.current.setCursor(cursorPosition);
          }
        }
      });

      socketRef.current.on(
        "cursor-move",
        ({ username: remoteUser, cursor }) => {
          if (remoteUser === username || !editorRef.current) return;

          if (remoteCursorsRef.current[remoteUser]) {
            remoteCursorsRef.current[remoteUser].clear();
          }

          const cursorNode = document.createElement("div");
          cursorNode.className = "remote-cursor-flag";
          cursorNode.innerHTML = `<span>${remoteUser}</span>`;

          remoteCursorsRef.current[remoteUser] = editorRef.current.setBookmark(
            cursor,
            {
              widget: cursorNode,
              insertLeft: true,
            },
          );
        },
      );

      socketRef.current.on("typing", ({ username: typingUser }) => {
        if (typingUser === username) return;

        setTypingUsers((prev) => {
          if (!prev.includes(typingUser)) return [...prev, typingUser];
          return prev;
        });

        if (typingTimeoutRef.current[typingUser]) {
          clearTimeout(typingTimeoutRef.current[typingUser]);
        }

        typingTimeoutRef.current[typingUser] = setTimeout(() => {
          setTypingUsers((prev) => prev.filter((u) => u !== typingUser));
        }, 2000);
      });
    }

    return () => {
      if (socketRef.current) {
        socketRef.current.off(ACTIONS.CODE_CHANGE);
        socketRef.current.off("typing");
        socketRef.current.off("cursor-move");
      }
    };
  }, [socketRef.current, username]);

  return (
    <>
      {typingUsers.length > 0 && (
        <div className="absolute top-2 right-6 z-50 bg-[#2b3040]/90 text-[#4aee88] text-xs font-bold px-3 py-1.5 rounded-full shadow-lg border border-[#4aee88]/30 backdrop-blur-sm transition-all duration-300 pointer-events-none">
          <span className="animate-pulse mr-1">●</span> {typingUsers.join(", ")}{" "}
          {typingUsers.length === 1 ? "is" : "are"} typing...
        </div>
      )}
      <textarea id="realtimeEditor"></textarea>
    </>
  );
};

export default Editor;
