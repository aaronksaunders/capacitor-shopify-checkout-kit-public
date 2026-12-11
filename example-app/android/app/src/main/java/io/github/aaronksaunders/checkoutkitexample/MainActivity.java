package io.github.aaronksaunders.checkoutkitexample;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

/** The sample app's only activity: Capacitor's bridge activity, drawn edge to edge. */
public class MainActivity extends BridgeActivity {

    /** Turns on edge-to-edge drawing after Capacitor has set up the bridge. */
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
