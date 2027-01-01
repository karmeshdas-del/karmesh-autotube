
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
    setTimeout(() => box.style.display = "none", 4000);
  } else {
    alert(message);
  }
}

function getBackend() {
  return backend.replace(/\/+$/, "");
}

function updateUploadButton() {
  if ($("upload")) {
    $("upload").disabled = isUploading || !sessionId || !selectedFile;
  }
}

function setStatus(connected, channelTitle = "") {
  if ($("status")) {
    $("status").textContent = connected
      ? "Connected: " + channelTitle
      : "Not connected";
  }
  updateUploadButton();
}

function saveBackend() {
  const value = $("backend").value.trim().replace(/\/+$/, "");

  try {
    if (new URL(value).protocol !== "https:") throw new Error();

    backend = value;
    localStorage.setItem("autotube_backend", backend);
    toast("Backend URL saved!");
    checkConnection();
  } catch {
    toast("Enter a valid HTTPS backend URL.");
  }
}

function connectYouTube() {
  location.href = getBackend() + "/auth/google";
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
        headers: { "x-autotube-session": sessionId },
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
    console.error("Connection error:", error);
    setStatus(false);
  }
}

function handleGoogleCallback() {
  const params = new URLSearchParams(location.search);
  const newSession = params.get("session");

  if (params.get("youtube") === "connected" && newSession) {
    sessionId = newSession;
    localStorage.setItem("autotube_session", sessionId);

    history.replaceState({}, document.title, location.pathname);
    toast("YouTube connected successfully!");
  }
}

// AI CONTENT GENERATOR
async function generateAI() {
  const topic = $("aiTopic").value.trim();

  if (!sessionId) {
    toast("Connect YouTube first.");
    return;
  }

  if (!topic) {
    toast("Please enter your video topic.");
    $("aiTopic").focus();
    return;
  }

  const button = $("generateAI");
  button.disabled = true;
  button.textContent = "Generating...";
  $("aiMessage").textContent = "AI is preparing your content...";
  $("aiResults").style.display = "none";

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 120000);

    let response;

    try {
      response = await fetch(getBackend() + "/api/ai/generate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-autotube-session": sessionId
        },
        body: JSON.stringify({
          topic,
          language: $("aiLanguage").value,
          type: $("aiType").value
        }),
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeout);
    }

    // SAFE RESPONSE HANDLING
    const rawResponse = await response.text();

    let data;

    try {
      data = JSON.parse(rawResponse);
    } catch {
      console.error("Server returned:", rawResponse);

      throw new Error(
        "Server returned HTML instead of JSON. HTTP Status: " +
        response.status +
        ". Check Render backend route."
      );
    }

    if (!response.ok || !data.ok) {
      throw new Error(
        data.error || "AI generation failed. HTTP " + response.status
      );
    }

    if (!Array.isArray(data.titles)) {
      throw new Error("AI returned invalid titles.");
    }

    $("aiTitles").replaceChildren();

    data.titles.forEach((title, index) => {
      const titleButton = document.createElement("button");
      titleButton.type = "button";
      titleButton.textContent = (index + 1) + ". " + title;

      titleButton.addEventListener("click", () => {
        $("title").value = title;
        toast("Title selected!");
      });

      $("aiTitles").appendChild(titleButton);
    });

    $("aiDescription").value = data.description || "";
    $("aiTags").value = (data.tags || []).join(", ");
    $("aiHashtags").value = (data.hashtags || []).join(" ");

    $("aiResults").style.display = "block";
    $("aiMessage").textContent = "AI content generated successfully!";

    toast("AI content ready!");

  } catch (error) {
    const message = error.name === "AbortError"
      ? "AI request timed out. Try again."
      : error.message;

    $("aiMessage").textContent = message;
    toast(message);

    console.error("AI generation error:", error);

  } finally {
    button.disabled = false;
    button.textContent = "✨ Generate with AI";
  }
}

// COPY AI CONTENT
async function copyField(id) {
  const value = $(id).value;

  if (!value) {
    toast("Nothing to copy.");
    return;
  }

  try {
    await navigator.clipboard.writeText(value);
    toast("Copied successfully!");
  } catch {
    $(id).select();
    document.execCommand("copy");
    toast("Copied!");
  }
}

function useAIContent() {
  $("description").value = $("aiDescription").value;
  $("tags").value = $("aiTags").value;

  toast("AI content added to upload form!");
}

// YOUTUBE VIDEO UPLOAD
function uploadVideo() {
  if (isUploading) return;

  if (!sessionId || !selectedFile) {
    toast("Connect YouTube and select a video first.");
    return;
  }

  const title = $("title").value.trim();

  if (!title) {
    toast("Enter video title first.");
    return;
  }

  const formData = new FormData();

  formData.append("video", selectedFile);
  formData.append("title", title);
  formData.append("description", $("description").value);
  formData.append("tags", $("tags").value);
  formData.append("privacyStatus", $("visibility").value);

  const xhr = new XMLHttpRequest();

  isUploading = true;
  updateUploadButton();

  $("upload").textContent = "Uploading 0%...";
  $("message").textContent = "Starting upload...";

  xhr.open("POST", getBackend() + "/api/youtube/upload");
  xhr.timeout = 600000;
  xhr.setRequestHeader("x-autotube-session", sessionId);

  xhr.upload.onprogress = event => {
    if (event.lengthComputable) {
      const percent = Math.round(event.loaded / event.total * 100);

      $("upload").textContent = "Uploading " + percent + "%...";
      $("message").textContent = "Uploading video: " + percent + "%";
    }
  };

  xhr.upload.onload = () => {
    $("upload").textContent = "Processing on YouTube...";
    $("message").textContent = "Waiting for YouTube...";
  };

  xhr.onload = () => {
    let data;

    try {
      data = JSON.parse(xhr.responseText);
    } catch {
      finishUpload("Invalid server response.");
      return;
    }

    if (xhr.status >= 200 && xhr.status < 300 && data.ok) {
      $("message").textContent = "Video uploaded successfully! ";

      const link = document.createElement("a");
      link.href = data.url;
      link.textContent = "Watch on YouTube";
      link.target = "_blank";
      link.rel = "noopener noreferrer";

      $("message").appendChild(link);

      selectedFile = null;
      $("video").value = "";
      $("filename").textContent = "No video selected";
      $("count").textContent = "0 videos";

      toast("YouTube upload successful!");

    } else {
      finishUpload(data.error || "Upload failed.");
      return;
    }

    resetUpload();
  };

  xhr.onerror = () => {
    finishUpload("Network or CORS error. Check backend.");
  };

  xhr.ontimeout = () => {
    finishUpload("Upload timed out. Check YouTube and Render logs.");
  };

  xhr.send(formData);
}

function finishUpload(message) {
  $("message").textContent = message;
  toast(message);
  resetUpload();
}

function resetUpload() {
  isUploading = false;
  $("upload").textContent = "Upload video";
  updateUploadButton();
}

// START APPLICATION
document.addEventListener("DOMContentLoaded", () => {
  $("backend").value = backend;

  $("save").addEventListener("click", saveBackend);
  $("connect").addEventListener("click", connectYouTube);
  $("upload").addEventListener("click", uploadVideo);
  $("generateAI").addEventListener("click", generateAI);

  $("copyDescription").addEventListener("click", () => {
    copyField("aiDescription");
  });

  $("copyTags").addEventListener("click", () => {
    copyField("aiTags");
  });

  $("copyHashtags").addEventListener("click", () => {
    copyField("aiHashtags");
  });

  $("video").addEventListener("change", event => {
    selectedFile = event.target.files[0] || null;

    $("filename").textContent = selectedFile
      ? selectedFile.name
      : "No video selected";

    $("count").textContent = selectedFile ? "1 video" : "0 videos";

    updateUploadButton();
  });

  const useButton = document.createElement("button");

  useButton.textContent = "Use AI Content in Upload Form";
  useButton.type = "button";
  useButton.addEventListener("click", useAIContent);

  $("aiResults").appendChild(useButton);

  handleGoogleCallback();
  checkConnection();
});
