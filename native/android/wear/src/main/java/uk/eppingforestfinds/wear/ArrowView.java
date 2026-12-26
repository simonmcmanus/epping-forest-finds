package uk.eppingforestfinds.wear;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.view.View;

/** The mock-up's arrow, pointing up, on a 100 by 100 grid. The view is rotated to turn it. */
final class ArrowView extends View {
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path path = new Path();

    ArrowView(Context context) {
        super(context);
        paint.setColor(context.getColor(R.color.arrow));
    }

    @Override
    protected void onSizeChanged(int width, int height, int oldWidth, int oldHeight) {
        path.reset();
        path.moveTo(width * 0.50f, height * 0.06f);
        path.lineTo(width * 0.82f, height * 0.88f);
        path.lineTo(width * 0.50f, height * 0.70f);
        path.lineTo(width * 0.18f, height * 0.88f);
        path.close();
    }

    @Override
    protected void onDraw(Canvas canvas) {
        canvas.drawPath(path, paint);
    }
}
