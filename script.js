
const $ = id => document.getElementById(id);

const DEFAULT_BACKEND = "https://karmesh-autotube.onrender.com";

let backend = localStorage.getItem("autotube_backend") || DEFAULT_BACKEND;
let sessionId = localStorage.getItem("autotube_session") || "";
let selectedFile = null;
let analyzerFile = null;
let isUploading = false;
let isAnalyzing = false;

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
  $("status").textContent = connected
    ? "Connected: " + channelTitle
    : "Not connected";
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
    console.error(error);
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

async function readJSON(response) {
  const raw = await response.text();

  try {
    return JSON.parse(raw);
  } catch {
    console.error("Server response:", raw);
    throw new Error(
      "Server returned invalid response. HTTP " + response.status
    );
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

    const data = await readJSON(response);

    if (!response.ok || !data.ok) {
      throw new Error(data.error || "AI generation failed.");
    }

    $("aiTitles").replaceChildren();

    (data.titles || []).forEach((title, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = (index + 1) + ". " + title;

      button.addEventListener("click", () => {
        $("title").value = title;
        toast("Title selected!");
      });

      $("aiTitles").appendChild(button);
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
    console.error("AI error:", error);

  } finally {
    button.disabled = false;
    button.textContent = "✨ Generate with AI";
  }
}

// COPY CONTENT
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

// AI VIDEO ANALYZER
async function analyzeVideo() {
  if (isAnalyzing) return;

  if (!analyzerFile) {
    toast("Please select a video first.");
    return;
  }

  if (!sessionId) {
    toast("Connect YouTube first.");
    return;
  }

  const button = $("analyzeVideo");
  button.disabled = true;
  isAnalyzing = true;
  button.textContent = "Analyzing video...";
  $("analyzerMessage").textContent =
    "Uploading video to AI. Please wait...";
  $("analyzerResults").style.display = "none";

  try {
    const formData = new FormData();

    formData.append("video", analyzerFile);
    formData.append("language", $("analyzerLanguage").value);
    formData.append("type", $("analyzerType").value);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 600000);

    let response;

    try {
      response = await fetch(
        getBackend() + "/api/ai/analyze",
        {
          method: "POST",
          headers: {
            "x-autotube-session": sessionId
          },
          body: formData,
          signal: controller.signal
        }
      );
    } finally {
      clearTimeout(timeout);
    }

    const data = await readJSON(response);

    if (!response.ok || !data.ok) {
      throw new Error(data.error || "Video analysis failed.");
    }

    $("analyzerSummary").value = data.summary || "";

    $("analyzerTitles").replaceChildren();

    (data.titles || []).forEach((title, index) => {
      const titleButton = document.createElement("button");
      titleButton.type = "button";
      titleButton.textContent = (index + 1) + ". " + title;

      titleButton.addEventListener("click", () => {
        $("title").value = title;
        toast("Video title selected!");
      });

      $("analyzerTitles").appendChild(titleButton);
    });

    $("analyzerDescription").value = data.description || "";
    $("analyzerTags").value = (data.tags || []).join(", ");
    $("analyzerHashtags").value = (data.hashtags || []).join(" ");

    $("analyzerResults").style.display = "block";
    $("analyzerMessage").textContent =
      "Video analyzed successfully!";

    toast("AI Video Analysis completed!");

  } catch (error) {
    const message = error.name === "AbortError"
      ? "Video analysis timed out. Try a shorter video."
      : error.message;

    $("analyzerMessage").textContent = message;
    toast(message);
    console.error("Analyzer error:", error);

  } finally {
    isAnalyzing = false;
    button.disabled = false;
    button.textContent = "🔍 Analyze Video with AI";
  }
}

function useAnalyzerContent() {
  $("description").value = $("analyzerDescription").value;
  $("tags").value = $("analyzerTags").value;

  toast("Analyzed content added to upload form!");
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

  $("analyzerVideo").addEventListener("change", event => {
    analyzerFile = event.target.files[0] || null;

    $("analyzerFilename").textContent = analyzerFile
      ? analyzerFile.name
      : "No video selected";

    $("analyzerMessage").textContent = analyzerFile
      ? "Video selected. Ready to analyze."
      : "Choose a video to begin analysis.";

    $("analyzerResults").style.display = "none";
  });

  $("analyzeVideo").addEventListener("click", analyzeVideo);

  $("copyAnalyzerDescription").addEventListener("click", () => {
    copyField("analyzerDescription");
  });

  $("copyAnalyzerTags").addEventListener("click", () => {
    copyField("analyzerTags");
  });

  $("useAnalyzerContent").addEventListener("click", useAnalyzerContent);

  const useButton = document.createElement("button");
  useButton.textContent = "Use AI Content in Upload Form";
  useButton.type = "button";
  useButton.addEventListener("click", useAIContent);

  $("aiResults").appendChild(useButton);

  handleGoogleCallback();
  checkConnection();
});
