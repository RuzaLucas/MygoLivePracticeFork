#!/usr/bin/env python3
"""Convert a fixed-frame-rate, single-dancer video to a Wotagei pose entry."""

import argparse
import json
import math
from pathlib import Path
import sys


JOINT_NAMES = ('左肩', '右肩', '左肘', '右肘', '左腕', '右腕',
               '左髋', '右髋', '左膝', '右膝', '左踝', '右踝')
POSE_INDICES = (11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28)
SHOULDER_WIDTH = 0.64


def read_poses(args, cv2, mp, np):
    video = cv2.VideoCapture(str(args.video))
    try:
        if not video.isOpened():
            raise ValueError(f'无法打开视频：{args.video}')
        fps = video.get(cv2.CAP_PROP_FPS)
        if not math.isfinite(fps) or fps <= 0:
            raise ValueError('无法读取视频帧率，请使用固定帧率的视频')

        first = round(args.start * fps)
        last = round(args.end * fps) if args.end is not None else math.inf
        calibration_index = (round(args.calibration_time * fps)
                             if args.calibration_time is not None else None)
        last_needed = max(last, calibration_index if calibration_index is not None else 0)
        options = mp.tasks.vision.PoseLandmarkerOptions(
            base_options=mp.tasks.BaseOptions(model_asset_path=str(args.model)),
            running_mode=mp.tasks.vision.RunningMode.VIDEO,
            num_poses=1,
        )
        frames = []
        calibration = None
        index = 0
        previous_ms = -1
        with mp.tasks.vision.PoseLandmarker.create_from_options(options) as detector:
            while index <= last_needed:
                ok, frame = video.read()
                if not ok:
                    break
                in_clip = first <= index <= last
                if in_clip or index == calibration_index:
                    rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                    image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
                    timestamp_ms = max(round(index * 1000 / fps), previous_ms + 1)
                    result = detector.detect_for_video(image, timestamp_ms)
                    previous_ms = timestamp_ms
                    points = np.full((len(POSE_INDICES), 2), np.nan)
                    if result.pose_landmarks:
                        landmarks = result.pose_landmarks[0]
                        height, width = rgb.shape[:2]
                        for joint, pose_index in enumerate(POSE_INDICES):
                            point = landmarks[pose_index]
                            if (point.visibility is not None and point.visibility >= args.visibility
                                    and math.isfinite(point.x) and math.isfinite(point.y)):
                                points[joint] = (point.x * width, point.y * height)
                    if in_clip:
                        frames.append(points)
                    if index == calibration_index:
                        calibration = points
                index += 1
        if len(frames) < 2:
            raise ValueError('动作区间至少需要两个可读取的视频帧，请检查 --start 和 --end')
        if args.end is not None and args.end > index / fps + 1e-6:
            raise ValueError(f'动作结束时间 {args.end:g}s 超出已解码视频（约 {index / fps:.3f}s）')
        if calibration_index is not None and calibration is None:
            raise ValueError('--calibration-time 超出视频范围')
        return np.stack(frames), calibration
    finally:
        video.release()


def convert_poses(frames, calibration, frame_count, np):
    # Use pixel coordinates so one unit has the same length on both image axes.
    widths = np.linalg.norm(frames[:, 0] - frames[:, 1], axis=1)
    if calibration is not None:
        width = np.linalg.norm(calibration[0] - calibration[1])
    else:
        usable_widths = widths[np.isfinite(widths) & (widths > 1)]
        width = np.median(usable_widths) if usable_widths.size else math.nan
    if not math.isfinite(width) or width <= 1:
        raise ValueError('无法标定肩宽，请选择双肩清晰可见的正面 T-pose 帧')

    time = np.arange(len(frames))
    valid = np.isfinite(frames).all(axis=2)
    missing = int((~valid).sum())
    for joint, name in enumerate(JOINT_NAMES):
        known = valid[:, joint]
        if np.count_nonzero(known) < 2:
            raise ValueError(f'{name}在动作区间内的可用帧不足，请检查取景或调整 --visibility')
        for axis in range(2):
            frames[:, joint, axis] = np.interp(time, time[known], frames[known, joint, axis])

    # A centered three-frame median removes isolated spikes and preserves endpoints.
    smooth = frames.copy()
    if len(frames) >= 3:
        smooth[1:-1] = np.median(np.stack([frames[:-2], frames[1:-1], frames[2:]]), axis=0)
    hip = (smooth[:, 6:7] + smooth[:, 7:8]) * 0.5
    # projectPose expects smaller y values above the hips, as in image coordinates.
    pose = (smooth - hip) * (SHOULDER_WIDTH / width)
    target = np.linspace(time[0], time[-1], frame_count)
    sampled = np.empty((frame_count, len(POSE_INDICES), 2))
    for joint in range(len(POSE_INDICES)):
        for axis in range(2):
            sampled[:, joint, axis] = np.interp(target, time, pose[:, joint, axis])
    return sampled.round(4).tolist(), missing


def technique_js(label, beats, frames):
    technique_id = json.dumps('extra-' + label, ensure_ascii=False)
    motion = json.dumps(dict(label=label, beats=beats, reviewed=False, frames=frames),
                        ensure_ascii=False, allow_nan=False, separators=(',', ':'))
    return ('\n{\n'
            '  const poses = window.__WOTAGEI_POSES__ ||= {};\n'
            '  const extra = poses.extra ||= {};\n'
            '  const techniques = extra.techniques ||= {};\n'
            f'  techniques[{technique_id}] = {motion};\n'
            '}\n')


def main():
    parser = argparse.ArgumentParser(description='从单人全身视频生成可追加到地下艺扩展动作库的 JS 文件。')
    parser.add_argument('video', type=Path, help='固定帧率的视频文件，例如 MP4')
    parser.add_argument('--model', type=Path, required=True, help='MediaPipe Pose Landmarker .task 模型')
    parser.add_argument('--label', required=True, help='菜单名称，用于构造 extra-动作名')
    parser.add_argument('--beats', required=True, type=int, help='动作拍数')
    parser.add_argument('--frames-per-beat', type=int, default=4, help='每拍输出帧数，默认 4')
    parser.add_argument('--start', type=float, default=0, help='动作开始时间（秒），默认从视频开头开始')
    ending = parser.add_mutually_exclusive_group()
    ending.add_argument('--end', type=float, help='动作结束时间（秒）')
    ending.add_argument('--bpm', type=float, help='录制时的 BPM（80–220），按拍数推算结束时间')
    parser.add_argument('--calibration-time', type=float, help='同一视频内的正面 T-pose 时间（秒），省略则用动作区间肩宽中位数')
    parser.add_argument('--visibility', type=float, default=0.5, help='最低关节可见度，默认 0.5')
    parser.add_argument('--output', type=Path, required=True, help='输出到一个新的 JS 文件')
    args = parser.parse_args()
    args.label = args.label.strip()
    if not args.label or args.beats < 1 or args.frames_per_beat < 1:
        parser.error('动作名称不能为空，拍数和每拍帧数必须为正整数')
    frame_count = args.beats * args.frames_per_beat
    if frame_count < 2:
        parser.error('至少需要两个输出帧')
    if not 0 < args.visibility <= 1:
        parser.error('--visibility 必须大于 0 且不超过 1')
    for flag, value in [('--start', args.start), ('--end', args.end),
                        ('--calibration-time', args.calibration_time)]:
        if value is not None and (not math.isfinite(value) or value < 0):
            parser.error(f'{flag} 必须是有限的非负数')
    if args.bpm is not None:
        if not 80 <= args.bpm <= 220:
            parser.error('--bpm 必须在 80–220 范围内')
        args.end = args.start + args.beats * (60 / args.bpm)
    if args.end is not None and args.end <= args.start:
        parser.error('--end 必须大于 --start')

    try:
        import cv2
        import mediapipe as mp
        import numpy as np
    except ImportError as exc:
        parser.exit(1, f'无法加载动捕依赖（{exc}）。请在虚拟环境安装 mediapipe、opencv-contrib-python 和 numpy。\n')

    for path in (args.video, args.model):
        if not path.is_file():
            parser.error(f'找不到文件：{path}')
    if args.output.exists():
        parser.error(f'输出文件已存在：{args.output}')
    try:
        source, calibration = read_poses(args, cv2, mp, np)
        frames, missing = convert_poses(source, calibration, frame_count, np)
        output = technique_js(args.label, args.beats, frames)
        with args.output.open('x', encoding='utf-8') as target:
            target.write(output)
    except (cv2.error, OSError, RuntimeError, ValueError) as exc:
        parser.exit(1, f'动捕失败：{exc}\n')
    anchor = 'T-pose 肩宽' if calibration is not None else '动作区间肩宽中位数'
    print(f'{args.output}：{len(source)} 帧 → {len(frames)} 帧 / {args.beats} 拍，'
          f'补齐 {missing}/{len(source) * len(POSE_INDICES)} 个关节点，使用{anchor}标定。')


if __name__ == '__main__':
    main()
