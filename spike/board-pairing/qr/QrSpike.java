// 기술 시험 C (docs/spec-board-pairing.md 10-3): 칠판 앱이 QR을 그릴 수 있는가, 사진으로 찍어도 읽히는가.
// 제품 코드가 아니다. run.sh가 라이브러리를 임시 폴더에 받아 실행한다(저장소에 jar를 넣지 않는다).
// QR 만들기: io.nayuki:qrcodegen (MIT). 읽기 확인: ZXing core/javase (Apache-2.0, 시험에서만).
import io.nayuki.qrcodegen.QrCode;
import com.google.zxing.*;
import com.google.zxing.client.j2se.BufferedImageLuminanceSource;
import com.google.zxing.common.HybridBinarizer;
import java.awt.*;
import java.awt.geom.AffineTransform;
import java.awt.image.*;
import java.io.File;
import java.util.*;
import javax.imageio.ImageIO;

public class QrSpike {
  static BufferedImage render(QrCode qr, int scale, int border) {
    int n = (qr.size + border * 2) * scale;
    BufferedImage img = new BufferedImage(n, n, BufferedImage.TYPE_INT_RGB);
    for (int y = 0; y < n; y++) for (int x = 0; x < n; x++) {
      int mx = x / scale - border, my = y / scale - border;
      img.setRGB(x, y, qr.getModule(mx, my) ? 0x000000 : 0xFFFFFF);
    }
    return img;
  }
  static String decode(BufferedImage img) {
    try {
      Map<DecodeHintType,Object> h = new EnumMap<>(DecodeHintType.class);
      h.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);
      return new MultiFormatReader().decode(new BinaryBitmap(new HybridBinarizer(new BufferedImageLuminanceSource(img))), h).getText();
    } catch (Exception e) { return null; }
  }
  // 사진처럼: 회색 배경 큰 캔버스에 작게, 살짝 기울이고, 흐리게, 잡음 섞기
  static BufferedImage photo(BufferedImage src, int targetPx, double deg, long seed) {
    int W = targetPx * 3;
    BufferedImage out = new BufferedImage(W, W, BufferedImage.TYPE_INT_RGB);
    Graphics2D g = out.createGraphics();
    g.setColor(new Color(90, 95, 100)); g.fillRect(0, 0, W, W);
    g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
    AffineTransform t = new AffineTransform();
    t.translate(W / 2.0, W / 2.0); t.rotate(Math.toRadians(deg));
    double s = (double) targetPx / src.getWidth(); t.scale(s, s * 0.92); // 약간 원근(세로 눌림)
    t.translate(-src.getWidth() / 2.0, -src.getHeight() / 2.0);
    g.drawImage(src, t, null); g.dispose();
    float[] k = new float[9]; Arrays.fill(k, 1f / 9f);
    out = new ConvolveOp(new Kernel(3, 3, k), ConvolveOp.EDGE_NO_OP, null).filter(out, null);
    Random r = new Random(seed);
    for (int y = 0; y < W; y++) for (int x = 0; x < W; x++) {
      int c = out.getRGB(x, y) & 0xFF; int v = Math.max(0, Math.min(255, (int) (c * 0.8 + 30 + r.nextGaussian() * 8)));
      out.setRGB(x, y, (v << 16) | (v << 8) | v);
    }
    return out;
  }
  public static void main(String[] a) throws Exception {
    String id = "X".repeat(72); // 실제 배포 ID와 같은 길이의 가짜 값
    // 웹앱 주소 모양(길이)만 흉내 낸다. 실제 주소가 아니다. 실제 주소처럼 보이는 글자를 저장소에 남기지 않게 나눠 쓴다.
    String url = "https://script.google.com/macros/" + "s/" + id + "/exec?page=approve&r=k3J9qWm2Zp7Tx4Ld";
    System.out.println("url length=" + url.length());
    for (QrCode.Ecc ecc : new QrCode.Ecc[]{QrCode.Ecc.LOW, QrCode.Ecc.MEDIUM, QrCode.Ecc.QUARTILE}) {
      QrCode qr = QrCode.encodeText(url, ecc);
      System.out.println("ecc=" + ecc + " version=" + qr.version + " modules=" + qr.size + " (+border 4 => " + (qr.size + 8) + ")");
    }
    QrCode qr = QrCode.encodeSegments(io.nayuki.qrcodegen.QrSegment.makeSegments(url), QrCode.Ecc.MEDIUM, 1, 40, -1, false);
    BufferedImage big = render(qr, 12, 4);
    ImageIO.write(big, "png", new File(a[0] + "/qr-board.png"));
    System.out.println("png " + big.getWidth() + "px, decode clean=" + url.equals(decode(big)));
    for (int px : new int[]{57*8, 57*6, 57*5, 57*4, 57*3}) for (double deg : new double[]{0, 7, 15}) {
      BufferedImage p = photo(big, px, deg, px * 31 + (long) deg);
      boolean ok = url.equals(decode(p));
      System.out.println("photo qrPx=" + px + " (" + String.format("%.1f", px / 57.0) + "px/module) rot=" + deg + " decode=" + ok);
      if (px == 57*4 && deg == 15) ImageIO.write(p, "png", new File(a[0] + "/qr-photo-sim.png"));
    }
  }
}
