
const $ = id => document.getElementById(id);

const DEFAULT_BACKEND = "https://karmesh-autotube.onrender.com";

let backend = localStorage.getItem("autotube_backend") || DEFAULT_BACKEND;
let sessionId = localStorage.getItem("autotube_session") || "";
let selectedFile = null;
let isUploading = false;

function toast(message) {
  const box = $("toast");
  if (box) {
    box.textContent = message;
    box.style.display = "block";
    setTimeout(() => {
      box.style.display = "none";
    }, 5000);
  } else {
    alert(message);
  }
}

function getBackend() {
  return backend.replace(/\/+$/, "");
}

function setStatus(connected, channelTitle = "") {
  $("status").textContent = connected
    ? "Connected: " + channelTitle
    : "Not connected";

  updateUploadButton();
}

function updateUploadButton() {
  $("upload").disabled =
    isUploading || !sessionId || !selectedFile;
}

function saveBackend() {
  const value = $("backend").value.trim().replace(/\/+$/, "");

  try {
    const url = new URL(value);

    if (url.protocol !== "https:") {
      throw new Error("HTTPS required");
    }

    backend = value;
    localStorage.setItem("autotube_backend", backend);
    toast("Backend URL saved!");
    checkConnection();
  } catch (error) {
    toast("Please enter a valid HTTPS Backend URL.");
  }
}

function connectYouTube() {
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
        method: "GET",
        headers: {
          "x-autotube-session": sessionId
        },
        cache: "no-store"
      }
    );

    const data = await response.json();

    if (response.ok && data.connected) {
      setStatus(true, data.channelTitle || "YouTube");
    } else {
      setStatus(false);
    }
  } catch (error) {
    console.error("Connection check:", error);
    setStatus(false);
    toast("Backend connection check failed.");
  }
}

function handleGoogleCallback() {
  const params = new URLSearchParams(location.search);
  const newSession = params.get("session");

  if (params.get("youtube") === "connected" && newSession) {
    sessionId = newSession;
    localStorage.setItem("autotube_session", sessionId);

    history.replaceState(
      {},
      document.title,
      location.pathname
    );

    toast("YouTube connected successfully!");
  }
}

function uploadVideo() {
  if (isUploading) return;

  if (!sessionId) {
    toast("Please connect YouTube first.");
    return;
  }

  if (!selectedFile) {
    toast("Please select a video first.");
    return;
  }

  const title = $("title").value.trim();

  if (!title) {
    toast("Please enter a video title.");
    $("title").focus();
    return;
  }

  const formData = new FormData();

  formData.append("video", selectedFile);
  formData.append("title", title);
  formData.append("description", $("description").value);
  formData.append("tags", $("tags").value);
  formData.append("privacyStatus", $("visibility").value);

  const button = $("upload");
  const message = $("message");

  const xhr = new XMLHttpRequest();

  isUploading = true;
  updateUploadButton();

  button.textContent = "Uploading 0%...";
  message.textContent = "Connecting to backend...";

  xhr.open("POST", getBackend() + "/api/youtube/upload", true);

  xhr.timeout = 180000;

  xhr.setRequestHeader("x-autotube-session", sessionId);

  xhr.upload.onprogress = event => {
    if (event.lengthComputable) {
      const percent = Math.round(
        (event.loaded / event.total) * 100
      );

      button.textContent = "Uploading " + percent + "%...";
      message.textContent =
        "Sending video to backend: " + percent + "%";
    }
  };

  xhr.upload.onload = () => {
    button.textContent = "Processing on YouTube...";
    message.textContent =
      "Video sent. Waiting for YouTube to process it...";
  };

  xhr.onload = () => {
    let data;

    try {
      data = JSON.parse(xhr.responseText);
    } catch (error) {
      finish("Server returned an invalid response.");
      return;
    }

    if (xhr.status >= 200 && xhr.status < 300 && data.ok) {
      message.textContent = "Video uploaded successfully!";

      const link = document.createElement("a");
      link.href = data.url;
      link.textContent = "Open uploaded YouTube video";
      link.target = "_blank";
      link.rel = "noopener noreferrer";

      message.appendChild(document.createTextNode(" "));
      message.appendChild(link);

      toast("YouTube upload successful!");

      selectedFile = null;
      $("video").value = "";
      $("filename").textContent = "No video selected";
      $("count").textContent = "0 videos";
    } else {
      finish(
        "Upload failed: " +
        (data.error || "HTTP " + xhr.status)
      );
      return;
    }

    resetButton();
  };

  xhr.onerror = () => {
    finish(
      "Network/CORS error. Browser could not complete the request. Check Render logs."
    );
  };

  xhr.ontimeout = () => {
    finish(
      "Upload timed out after 3 minutes. Check Render logs before retrying."
    );
  };

  xhr.onabort = () => {
    finish("Upload was cancelled.");
  };

  xhr.send(formData);
}

function finish(errorMessage) {
  $("message").textContent = errorMessage;
  toast(errorMessage);
  resetButton();
}

function resetButton() {
  isUploading = false;
  $("upload").textContent = "Upload video";
  updateUploadButton();
}

document.addEventListener("DOMContentLoaded", () => {
  $("backend").value = backend;

  $("save").addEventListener("click", saveBackend);
  $("connect").addEventListener("click", connectYouTube);
  $("upload").addEventListener("click", uploadVideo);

  $("video").addEventListener("change", event => {
    selectedFile = event.target.files[0] || null;

    $("filename").textContent = selectedFile
      ? selectedFile.name
      : "No video selected";

    $("count").textContent = selectedFile
      ? "1 video"
      : "0 videos";

    updateUploadButton();
  });

  handleGoogleCallback();
  checkConnection();
});
