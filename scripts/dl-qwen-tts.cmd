@echo off
cd /d "%~dp0.."
set MS=https://www.modelscope.cn/api/v1/models/Qwen/Qwen3-TTS-12Hz-0.6B-Base/repo?Revision=master^&FilePath=
set OUT=.tts\models\qwen3-tts
curl -L --retry 8 --retry-delay 3 --retry-all-errors -C - -s -o "%OUT%\model.safetensors.part" "%MS%model.safetensors"
if not exist "%OUT%\model.safetensors.part" exit /b 1
move /y "%OUT%\model.safetensors.part" "%OUT%\model.safetensors" >nul
echo model.safetensors done
mkdir "%OUT%\speech_tokenizer" 2>nul
curl -L --retry 8 --retry-delay 3 --retry-all-errors -C - -s -o "%OUT%\speech_tokenizer\model.safetensors.part" "%MS%speech_tokenizer/model.safetensors"
if not exist "%OUT%\speech_tokenizer\model.safetensors.part" exit /b 1
move /y "%OUT%\speech_tokenizer\model.safetensors.part" "%OUT%\speech_tokenizer\model.safetensors" >nul
echo speech_tokenizer done
