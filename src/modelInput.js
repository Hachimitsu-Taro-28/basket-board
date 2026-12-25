// AIに渡す画像の色の整え方
//
// RF-DETR は、色をこの平均とばらつきで整えた画像で学習している。ところが、読み込んでいる
// ONNX版の設定では「整えない」になっていて、そのままだと自信が下がり、選手を見逃しやすい。
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

export function useTrainedColors(imageProcessor) {
  imageProcessor.image_mean ??= MEAN;
  imageProcessor.image_std ??= STD;
  imageProcessor.do_normalize = true;
}
