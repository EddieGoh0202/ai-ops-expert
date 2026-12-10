@echo off
cd /d "%~dp0.."
set MS=https://www.modelscope.cn/api/v1/models/Qwen/Qwen3-TTS-12Hz-0.6B-Base/repo?Revision=master^&FilePath=
set OUT=.tts\models\qwen3-tts
for %%F in (preprocessor_config.json tokenizer_config.json vocab.json) do (
  curl -L --retry 5 --retry-delay 2 -s -o "%OUT%\%%F" "%MS%%%F"
  echo %%F
)
for %%F in (config.json configuration.json preprocessor_config.json) do (
  curl -L --retry 5 --retry-delay 2 -s -o "%OUT%\speech_tokenizer\%%F" "%MS%speech_tokenizer/%%F"
  echo speech_tokenizer\%%F
)
