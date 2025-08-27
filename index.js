class AudioStreamWriter {
  constructor() {
    this.fileHandle = null;
    this.writable = null;
    this.isRecording = false;
    this.chunks = [];
    this.totalSize = 0;
    this.useFileSystemAPI = 'showSaveFilePicker' in window;
    
    // Attach to window for global access
    window.audioWriter = this;
  }

  async initialize(filename = 'audio_stream.wav') {
    try {
      if (this.useFileSystemAPI) {
        await this._initFileSystemAPI(filename);
      } else {
        await this._initFallbackMode();
      }
      this.isRecording = true;
      return true;
    } catch (error) {
      console.error('Failed to initialize audio writer:', error);
      return false;
    }
  }

  async _initFileSystemAPI(filename) {
    // Request file handle
    this.fileHandle = await window.showSaveFilePicker({
      suggestedName: filename,
      types: [{
        description: 'Audio files',
        accept: { 'audio/*': ['.wav', '.mp3', '.m4a', '.ogg'] }
      }]
    });

    // Create writable stream
    this.writable = await this.fileHandle.createWritable();
    // Don't get writer here - write directly to writable stream
  }

  async _initFallbackMode() {
    // Fallback: collect chunks for later download
    this.chunks = [];
    this.totalSize = 0;
    console.warn('Using fallback mode - large files may cause memory issues');
  }

  async appendData(audioData) {
    if (!this.isRecording) return false;

    try {
      // Convert different data types to Uint8Array
      let dataArray;
      if (audioData instanceof ArrayBuffer) {
        dataArray = new Uint8Array(audioData);
      } else if (audioData instanceof Uint8Array) {
        dataArray = audioData;
      } else if (typeof audioData === 'string') {
        dataArray = new TextEncoder().encode(audioData);
      } else {
        throw new Error('Unsupported data type');
      }

      if (this.useFileSystemAPI && this.writable) {
        // Write directly to file
        await this.writable.write(dataArray);
      } else {
        // Fallback: store in memory chunks
        this.chunks.push(dataArray);
        this.totalSize += dataArray.byteLength;
        
        // Memory protection - warn if getting too large
        if (this.totalSize > 500 * 1024 * 1024) { // 500MB warning
          console.warn(`Memory usage: ${(this.totalSize / 1024 / 1024).toFixed(2)}MB`);
        }
      }
      
      return true;
    } catch (error) {
      console.error('Failed to append audio data:', error);
      return false;
    }
  }

  async stop() {
    if (!this.isRecording) return null;
    
    this.isRecording = false;

    try {
      if (this.useFileSystemAPI && this.writable) {
        // Close file system writable stream
        await this.writable.close();
        
        return {
          success: true,
          fileHandle: this.fileHandle,
          method: 'filesystem'
        };
      } else {
        // Fallback: trigger download
        return await this._downloadFallback();
      }
    } catch (error) {
      console.error('Failed to stop recording:', error);
      return { success: false, error: error.message };
    }
  }

  async _downloadFallback() {
    if (this.chunks.length === 0) {
      return { success: false, error: 'No data to save' };
    }

    try {
      // Create blob from chunks
      const blob = new Blob(this.chunks, { type: 'audio/wav' });
      
      // Create download link
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `audio_stream_${Date.now()}.wav`;
      
      // Trigger download
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      
      // Cleanup
      URL.revokeObjectURL(url);
      this.chunks = [];
      this.totalSize = 0;
      
      return {
        success: true,
        size: blob.size,
        method: 'download'
      };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  getStatus() {
    return {
      isRecording: this.isRecording,
      useFileSystemAPI: this.useFileSystemAPI,
      totalSize: this.totalSize,
      chunksCount: this.chunks.length
    };
  }

  // Audio data interceptor - call this from your WebSocket/service handlers
  async interceptAudioData(data, format = 'auto') {
    if (!this.isRecording) {
      console.warn('AudioStreamWriter not recording, ignoring data');
      return false;
    }

    try {
      let audioData;

      // Auto-detect or handle specified formats
      switch (format) {
        case 'base64':
          audioData = Uint8Array.from(atob(data), c => c.charCodeAt(0));
          break;
        
        case 'arraybuffer':
          audioData = new Uint8Array(data);
          break;
        
        case 'uint8array':
          audioData = data;
          break;
        
        case 'blob':
          audioData = new Uint8Array(await data.arrayBuffer());
          break;
        
        case 'json':
          // Extract audio data from JSON object
          if (data.audioData) {
            return await this.interceptAudioData(data.audioData, 'base64');
          } else if (data.audio) {
            return await this.interceptAudioData(data.audio, 'auto');
          }
          break;
        
        case 'auto':
        default:
          // Auto-detect data type
          if (typeof data === 'string') {
            // Try base64 first, fallback to UTF-8
            try {
              audioData = Uint8Array.from(atob(data), c => c.charCodeAt(0));
            } catch {
              audioData = new TextEncoder().encode(data);
            }
          } else if (data instanceof ArrayBuffer) {
            audioData = new Uint8Array(data);
          } else if (data instanceof Uint8Array) {
            audioData = data;
          } else if (data instanceof Blob) {
            audioData = new Uint8Array(await data.arrayBuffer());
          } else if (typeof data === 'object' && data !== null) {
            // Treat as JSON object
            return await this.interceptAudioData(data, 'json');
          } else {
            throw new Error(`Unsupported data type: ${typeof data}`);
          }
          break;
      }

      return await this.appendData(audioData);
    } catch (error) {
      console.error('Error intercepting audio data:', error);
      return false;
    }
  }

  // Convenience method to get interceptor function for external services
  getInterceptor() {
    return (data, format) => this.interceptAudioData(data, format);
  }

  // Utility to check File System API support
  static isFileSystemAPISupported() {
    return 'showSaveFilePicker' in window;
  }

  // Reset for new recording
  reset() {
    this.fileHandle = null;
    this.writable = null;
    this.isRecording = false;
    this.chunks = [];
    this.totalSize = 0;
  }
}

// Usage example:
/*
// Initialize
const audioWriter = new AudioStreamWriter();

// Start recording
await audioWriter.initialize('my_audio.wav');

// For WebSocket interception
const ws = new WebSocket('ws://your-audio-stream');
audioWriter.interceptWebSocketAudio(ws);

// Manual data append
await audioWriter.appendData(audioDataArray);

// Stop and save anytime
const result = await audioWriter.stop();
console.log('Recording saved:', result);

// Check status
console.log('Status:', audioWriter.getStatus());

// Access globally
window.audioWriter.stop();
*/