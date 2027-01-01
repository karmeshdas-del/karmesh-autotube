
const $ = (id) => document.getElementById(id);

const DEFAULT_BACKEND = "https://karmesh-autotube.onrender.com";

let backend = localStorage.getItem("autotube_backend") || DEFAULT_BACKEND;
let sessionId = localStorage.getItem("autotube_session") || "";
let selectedFile = null;

function toast(message) {
  const box = $("toast");
  if (box) {
    box.textContent = message;
    box.style.display = "block";
    setTimeout(() => {
      box.style.display = "none";
    }, 3500);
  } else {
    alert(message);
  }
}

function getBackend() {
  return backend.replace(/\/+$/, "");
}

function setStatus(connected, channelTitle = "") {
  const status = $("status");
  if (status) {
    status.textContent = connected
      ? "Connected: " + channelTitle
      : "Not connected";
  }

  const uploadButton = $("upload");
  if (uploadButton) {
    uploadButton.disabled = !connected || !selectedFile;
  }
}

function saveBackend() {
  const field = $("backend");
  const value = field.value.trim().replace(/\/+$/, "");

  if (!value.startsWith("https://")) {
    toast("Please enter a valid HTTPS Backend URL.");
    return;
  }

  backend = value;
  localStorage.setItem("autotube_backend", backend);
  field.value = backend;
  toast("Backend URL saved!");
  checkConnection();
}

function connectYouTube() {
  if (!backend) {
    toast("Backend URL missing.");
    return;
  }

  window.location.href = getBackend() + "/auth/google";
}

async function checkConnection() {
  if (!sessionId) {
    setStatus(false);
    return;
  }

  try {
    const response = await fetch(
      getBackend() + "/api/youtube/status",
      {
        headers: {
          "x-autotube-session": sessionId
        }
      }
    );

    const data = await response.json();

    if (response.ok && data.connected) {
      setStatus(true, data.channelTitle || "YouTube");
      return;
    }

    setStatus(false);
    toast("YouTube session expired. Please connect again.");
  } catch (error) {
    console.error(error);
    setStatus(false);
    toast("Cannot reach backend. Please try again.");
  }
}

function handleGoogleCallback() {
  const params = new URLSearchParams(window.location.search);
  const newSession = params.get("session");
  const result = params.get("youtube");

  if (result === "connected" && newSession) {
    sessionId = newSession;
    localStorage.setItem("autotube_session", sessionId);

    window.history.replaceState(
      {},
      document.title,
      window.location.pathname
    );

    toast("Google account connected!");
  }
}

async function uploadVideo() {
  if (!sessionId) {
    toast("Please connect YouTube first.");
    return;
  }

  if (!selectedFile) {
    toast("Please choose a video first.");
    return;
  }

  const formData = new FormData();
  formData.append("video", selectedFile);
  formData.append("title", $("title").value.trim() || "Untitled");
  formData.append("description", $("description").value);
  formData.append("tags", $("tags").value);
  formData.append("privacyStatus", $("visibility").value);

  const button = $("upload");
  button.disabled = true;
  button.textContent = "Uploading...";

  $("message").textContent = "Uploading your video. Please wait...";

  try {
    const response = await fetch(
      getBackend() + "/api/youtube/upload",
      {
        method: "POST",
        headers: {
          "x-autotube-session": sessionId
        },
        body: formData
      }
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Upload failed");
    }

    $("message").textContent = "Video uploaded successfully! ";

    const link = document.createElement("a");
    link.href = data.url;
    link.textContent = "Open uploaded YouTube video";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    $("message").appendChild(link);

    toast("Upload completed!");

    selectedFile = null;
    $("video").value = "";
    $("filename").textContent = "No video selected";
    $("count").textContent = "0 videos";
  } catch (error) {
    $("message").textContent = error.message;
    toast(error.message);
  } finally {
    button.textContent = "Upload video";
    button.disabled = !sessionId || !selectedFile;
  }
}

document.addEventListener("DOMContentLoaded", () => {
  $("backend").value = backend;

  $("save").addEventListener("click", saveBackend);
  $("connect").addEventListener("click", connectYouTube);
  $("upload").addEventListener("click", uploadVideo);

  $("video").addEventListener("change", (event) => {
    selectedFile = event.target.files[0] || null;

    $("filename").textContent = selectedFile
      ? selectedFile.name
      : "No video selected";

    $("count").textContent = selectedFile ? "1 video" : "0 videos";

    $("upload").disabled = !sessionId || !selectedFile;
  });

  handleGoogleCallback();
  checkConnection();
});
