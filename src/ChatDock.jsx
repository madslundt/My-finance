import { useEffect, useRef } from "react";
import { ChevronDown, MessageCircle, Minus, Plus } from "lucide-react";

export function ChatDock({ open, onOpen, onMinimize, onNewChat, children }) {
  const launcher = useRef(null);
  const panel = useRef(null);

  useEffect(() => {
    if (open) panel.current?.focus({ preventScroll: true });
  }, [open]);

  function minimize() {
    onMinimize();
    launcher.current?.focus({ preventScroll: true });
  }

  return (
    <div className="chatDock">
      {open && (
        <section
          ref={panel}
          id="fjord-chat"
          className="chat panel"
          role="dialog"
          aria-labelledby="fjord-chat-title"
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key === "Escape") minimize();
          }}
        >
          <div className="chatBar">
            <h2 id="fjord-chat-title">Spørg Fjord</h2>
            <button type="button" className="chatNew" onClick={onNewChat}>
              <Plus size={16} aria-hidden="true" />
              Ny chat
            </button>
            <button
              type="button"
              className="square chatMinimize"
              aria-label="Minimér chat"
              title="Minimér chat"
              onClick={minimize}
            >
              <Minus size={20} aria-hidden="true" />
            </button>
          </div>
          {children}
        </section>
      )}
      <button
        ref={launcher}
        type="button"
        className="dark chatLauncher"
        aria-label={open ? "Skjul chat" : "Spørg Fjord"}
        aria-expanded={open}
        aria-controls={open ? "fjord-chat" : undefined}
        title={open ? "Skjul chat" : "Spørg Fjord"}
        onClick={open ? minimize : onOpen}
      >
        {open ? (
          <ChevronDown size={25} aria-hidden="true" />
        ) : (
          <MessageCircle size={25} aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
